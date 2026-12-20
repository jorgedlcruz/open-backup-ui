// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file)

const {
  getAzureInventory, getAzureCosts, getAzureSlaReport, getAzureWorkers, cachedAzureLensInputs,
} = require('../lib/vbazure/service.ts')
const { cacheSettingsStore } = require('../lib/server/cache-settings.ts')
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

test('live and daily cost requests share a scoped simulation without reading session or point history', async () => {
  const client = appliance('cost')
  // Mimic the independent service modules loaded by the collector and a route handler.
  delete require.cache[require.resolve('../lib/vbazure/service.ts')]
  const { getAzureCosts: daily } = require('../lib/vbazure/service.ts')
  const original = client.request
  let simulations = 0
  client.request = async (path, options) => {
    if (path.startsWith('/api/v10/policies/virtualMachines?')) {
      return Response.json({ results: [{id:'vm',name:'Daily',isEnabled:true}] })
    }
    if (path === '/policies/virtualMachines/vm') return Response.json({ id:'vm',isEnabled:true })
    if (path.includes('/estimateCost?')) {
      simulations++
      assert.ok(options.signal instanceof AbortSignal)
      return Response.json({ metadata:{currencyIsoCode:'USD'}, results:[
        {name:'VM',totalPerMonth:{pricePerMonth:{type:'Valid',value:12}}}
      ]})
    }
    return original(path)
  }
  const [result, sample] = await Promise.all([getAzureCosts(client, false), daily(client, true)])
  assert.equal(result, sample)
  assert.equal(result.data.estimates[0].rows[0].total, 12)
  assert.equal(await getAzureCosts(client, false), result)
  assert.equal(simulations, 1)
  const values = await Promise.all([getAzureCosts(client, true), getAzureCosts(client, true)])
  assert.equal(values[0], values[1])
  assert.notEqual(values[0], result)
  assert.equal(simulations, 2)
  assert.ok(!client.requests.some(path => /license|jobSessions|restorePoints|slaReport|policyTemplates/.test(path)))
  assert.notEqual(await getAzureCosts(appliance('rotated'), false), values[0])
})

test('a new UTC day starts a fresh quote even inside the live cache interval', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.parse('2026-12-19T23:59:59Z')})
  const client = appliance('midnight')
  const previous = await getAzureCosts(client, false)
  t.mock.timers.tick(2000)
  const next = await getAzureCosts(client, false)
  assert.notEqual(previous, next)
  assert.equal(next.asOf, '2026-12-20T00:00:01.000Z')
})

test('Azure Lens previews use the newest reports across route bundles without new appliance requests', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.parse('2026-12-19T12:00:00Z')})
  const client = appliance('lens')
  const rotated = appliance('lens-rotated')
  assert.deepEqual(await cachedAzureLensInputs(client), {})
  assert.equal(client.requests.length, 0)
  await getAzureInventory(client, { days: 30 })
  await getAzureSlaReport(client, 7, false)
  t.mock.timers.tick(1000)
  const inventory = await getAzureInventory(client, { days: 7, history: true })
  const sla = await getAzureSlaReport(client, 30, false)
  const costs = await getAzureCosts(client, false)
  const workers = await getAzureWorkers(client, false)
  const count = client.requests.length
  delete require.cache[require.resolve('../lib/vbazure/service.ts')]
  const chooser = require('../lib/vbazure/service.ts')
  const preview = await chooser.cachedAzureLensInputs(client)
  assert.equal(preview.inventory, inventory)
  assert.equal(preview.sla, sla)
  assert.equal(preview.costs, costs)
  assert.equal(preview.workers, workers)
  assert.deepEqual(await chooser.cachedAzureLensInputs(rotated), {})
  assert.equal(client.requests.length, count)
  assert.equal(rotated.requests.length, 0)
})

test('Azure Lens previews skip pending refreshes and failed reports', async () => {
  const client = appliance('lens-refresh')
  await getAzureWorkers(client, false)
  const request = client.request
  let release
  const gate = new Promise(resolve => { release = resolve })
  client.request = async path => { await gate; return request(path) }
  const pending = getAzureWorkers(client, true)
  const preview = await Promise.race([
    cachedAzureLensInputs(client), new Promise(resolve => setImmediate(() => resolve('blocked'))),
  ])
  release()
  await pending
  assert.deepEqual(preview, {})
  client.requireLogin(true)
  await assert.rejects(getAzureWorkers(client, true))
  assert.deepEqual(await cachedAzureLensInputs(client), {})
})

test('Azure Lens previews honor the cache interval and only date-scoped inputs roll over at UTC midnight', async t => {
  t.mock.timers.enable({apis:['Date'], now:Date.parse('2026-12-19T23:58:00Z')})
  t.mock.method(cacheSettingsStore, 'read', () => ({ refreshMinutes: 1 }))
  const client = appliance('lens-ttl')
  const load = () => Promise.all([
    getAzureInventory(client), getAzureCosts(client, false), getAzureSlaReport(client, 7, false), getAzureWorkers(client, false),
  ])
  await load()
  t.mock.timers.tick(60_000)
  assert.deepEqual(await cachedAzureLensInputs(client), {})
  t.mock.timers.tick(59_000)
  const [inventory, costs, sla, workers] = await load()
  assert.deepEqual(await cachedAzureLensInputs(client), { inventory, costs, sla, workers })
  t.mock.timers.tick(1000)
  assert.deepEqual(await cachedAzureLensInputs(client), { workers })
})
