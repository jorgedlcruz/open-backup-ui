// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file)

const { getAzureInventory, getAzureCosts } = require('../lib/vbazure/service.ts')
const { readCacheScope } = require('../lib/server/read-cache-scope.ts')

function appliance(password) {
  const source = { id: 'same-id', username: 'test', password }
  const scope = readCacheScope('vbazure/https://example.test', '', source)
  const requests = []
  let denied = false
  let live = 1
  return {
    scope, requests,
    setUsed(count) { live = count },
    requireLogin(value) { denied = value },
    async request(path) {
      const url = new URL(path, 'https://example.test')
      requests.push(url.pathname)
      if (denied) return new Response('private authentication details', { status: 401 })
      if (url.pathname === '/api/v10/license') return Response.json({ licenseType: 'Subscription', totalInstancesUses: live, instances: 20 })
      if (url.pathname === '/api/v10/policy/vnet') return Response.json({})
      return Response.json({ results: [], totalCount: 0, offset: 0 })
    },
  }
}

test('Azure reads join one in-flight request and separate windows, task history and changed credentials', async () => {
  const first = appliance('one')
  const pending = getAzureInventory(first)
  const concurrent = getAzureInventory(first, { refresh: true })
  assert.equal(await pending, await concurrent)
  assert.equal(first.requests.filter(path => path === '/api/v10/license').length, 1)
  first.setUsed(2)
  assert.equal((await getAzureInventory(first)).license.used, 1)
  assert.equal((await getAzureInventory(first, { days: 7 })).license.used, 2)
  assert.equal((await getAzureInventory(first, { history: true })).license.used, 2)
  assert.equal((await getAzureInventory(first, { refresh: true })).license.used, 2)
  const rotated = appliance('two')
  rotated.setUsed(5)
  assert.equal((await getAzureInventory(rotated)).license.used, 5)
  assert.equal((await getAzureInventory(first)).license.used, 2)
})

test('a failed Azure refresh evicts the read and never publishes a revoked snapshot or raw error', async () => {
  const client = appliance('retry')
  await getAzureInventory(client)
  client.requireLogin(true)
  await assert.rejects(getAzureInventory(client, { refresh: true }), error => {
    assert.equal(error.status, 401)
    assert.doesNotMatch(error.message, /private authentication details/)
    return true
  })
  client.setUsed(7)
  client.requireLogin(false)
  assert.equal((await getAzureInventory(client)).license.used, 7)
})

test('costs share the scoped inventory and coalesce concurrent refreshes', async () => {
  const client = appliance('cost')
  await getAzureInventory(client)
  const result = await getAzureCosts(client, false)
  assert.equal(await getAzureCosts(client, false), result)
  const values = await Promise.all([getAzureCosts(client, true), getAzureCosts(client, true)])
  assert.equal(values[0], values[1])
  assert.notEqual(values[0], result)
  assert.equal(client.requests.filter(path => path === '/api/v10/license').length, 2)
})
