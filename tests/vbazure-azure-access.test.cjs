// Open Backup UI v1.6.0
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const https = require('node:https')
const { randomUUID } = require('node:crypto')
const { EventEmitter } = require('node:events')
const { Readable } = require('node:stream')
const ts = require('typescript')
const { NextRequest } = require('next/server')

require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file)

// Both import-time history paths and per-request credential paths must resolve
// under this test process's temporary directory. Never use the local server key.
const cwd = process.cwd(), scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'obu-azure-access-'))
process.chdir(scratch)
process.env.ENCRYPTION_KEY = randomUUID()
delete process.env.VBAZURE_ARM_SOURCE_ID
after(() => { process.chdir(cwd); fs.rmSync(scratch, { recursive: true, force: true }) })

let site
function loadRoutes() {
  const original = Module._load
  try {
    Module._load = function (name, parent, ...rest) {
      if (name === 'next/headers') return { cookies: async () => ({
        get: key => key === 'veeam_vbazure_source_id' ? { value: site.selected } : undefined,
      }) }
      if (name === './config-store') return {
        configStore: { getById: id => site.sources.get(id), getAll: () => [] },
        vbrOrigin: source => 'https://' + source.host,
      }
      if (name === './token-manager') return { tokenManager: { getToken: async () => 'veeam-only-token' } }
      return original.call(this, name.startsWith('@/') ? path.join(__dirname, '..', name.slice(2)) : name, parent, ...rest)
    }
    return {
      access: require('../app/api/vbazure/azure-access/route.ts'),
      costs: require('../app/api/vbazure/actual-costs/route.ts'),
      client: require('../lib/server/vbazure.ts').azureClient,
      reader: require('../lib/server/azure-access.ts').readReader,
    }
  } finally { Module._load = original }
}
const { access, costs, client, reader } = loadRoutes()
const { storeReader } = require('../lib/server/azure-access.ts')
const { azureReaderCommand } = require('../lib/vbazure/azure-access.ts')
const app = 'https://console.example.test'
const accessPath = '/api/vbazure/azure-access'
const tenantId = randomUUID(), clientId = randomUUID(), subscriptionId = randomUUID(), accountId = randomUUID()
const vmId = '/subscriptions/' + subscriptionId + '/resourceGroups/Prod/providers/Microsoft.Compute/virtualMachines/Machine'
const scope = { subscriptionId, groups: ['Backup'] }
const source = () => ({
  id: randomUUID(), host: 'appliance.example.test', name: 'Appliance', platform: 'vbazure',
  protocol: 'https', username: 'operator', password: 'appliance-pass',
})

function fixture(t) {
  const first = source(), other = source()
  const account = { accountId, applicationId: clientId, name: 'Backup', tenantId, subscriptionIds: [subscriptionId],
    description: 'excluded-info', _links: { self: 'excluded-info' }, applicationCertificateName: 'excluded-info' }
  const subscription = { id: subscriptionId, tenantId, name: 'Primary', status: 'Active', environment: 'Global' }
  site = {
    first, other, selected: first.id, sources: new Map([[first.id, first], [other.id, other]]),
    reader: { tenantId, clientId, accountId, secret: 'fixture-secret-' + randomUUID(), costs: true, confirmed: true, scopes: [scope] },
    accounts: [account], subscriptions: [subscription], calls: [], reads: [], billingStatus: 200,
    vm: { isDeleted: false, subscriptionId, tenantId, azureId: vmId, azureEnvironment: 'Global' },
  }
  const page = results => Response.json({ results, totalCount: results.length, offset: 0 })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    site.reads.push({ url, options })
    if (url.pathname === '/api/v10/accounts/azure/service') return page(site.accounts)
    if (url.pathname === '/api/v10/cloudInfrastructure/subscriptions') return page(site.subscriptions)
    if (url.pathname === '/api/v10/virtualMachines') return page(site.inventory || [site.vm])
    const discovered = site.discovery?.[url.pathname]
    if (discovered) return Array.isArray(discovered) ? page(discovered) : Response.json(discovered)
    throw Error('Unexpected appliance call')
  })
  t.mock.method(https, 'request', (options, cb) => {
    const request = new EventEmitter()
    request.end = body => {
      site.calls.push({ ...options, body })
      function respond(status, data, headers = {}) {
        const res = Readable.from(data ? [Buffer.from(JSON.stringify(data))] : [])
        res.statusCode = status
        res.headers = headers
        cb(res)
      }
      if (options.hostname === 'login.microsoftonline.com') {
        if (site.loginError) return respond(401, { error: 'excluded-info' })
        return respond(200, { access_token: 'azure-only-token', token_type: 'Bearer', expires_in: 3600 })
      }
      if (options.hostname !== 'management.azure.com') return respond(400)
      if (options.path.startsWith(vmId + '?')) return respond(200, { id: vmId, properties: {
        instanceView: { statuses: [{ code: 'PowerState/running' }] }, networkProfile: { networkInterfaces: [] },
      } })
      if (options.path.includes('/Microsoft.CostManagement/query?')) {
        site.beforeBill?.()
        if (site.billingStatus !== 200) return respond(site.billingStatus, undefined, site.billingHeaders)
        if (site.report) return respond(200, { properties:site.report })
        return respond(200, { properties: { columns: ['PreTaxCost', 'Currency', 'UsageDate'].map(name => ({ name })),
          nextLink: site.more, rows: [[4.5, 'USD', Number(new Date().toISOString().slice(0, 8).replaceAll('-', '') + '01')]] } })
      }
      return respond(404)
    }
    return request
  })
  return site
}

async function receive(promise) {
  const response = await promise
  assert.match(response.headers.get('cache-control'), /no-store/)
  const body = await response.json()
  assert.doesNotMatch(JSON.stringify(body), /fixture-secret|excluded-info|azure-only-token|veeam-only-token|appliance-pass/)
  return { status: response.status, body }
}
const settings = (origin = app) => receive(access.GET(new NextRequest(origin + accessPath)))
const actuals = (id = site.selected, refresh = false) => receive(costs.GET(new NextRequest(
  app + '/api/vbazure/actual-costs?source=' + id + (refresh ? '&refresh=1' : ''))))
const post = (action, fields = {}, headers = {}, origin = app) => receive(access.POST(new NextRequest(origin + accessPath, {
  method: 'POST', headers: { origin, host: new URL(origin).host, 'content-type': 'application/json', ...headers },
  body: JSON.stringify({ action, source: site.selected, ...fields }),
})))
const save = (changes = {}) => post('save', { reader: { ...site.reader, ...changes } })
const file = async () => path.join(scratch, 'data', 'azure-access', (await client()).historyScope + '.json')
const billingCalls = () => site.calls.filter(call => call.path.includes('/Microsoft.CostManagement/query?')).length
const discoveryCalls = () => site.reads.filter(({ url }) =>
  !['/api/v10/accounts/azure/service', '/api/v10/cloudInfrastructure/subscriptions', '/api/v10/virtualMachines'].includes(url.pathname))

test('Cloud Shell creates one Reader app scoped exactly to the selected subscriptions', () => {
  const other = randomUUID()
  for (const ids of [[subscriptionId], [subscriptionId, other], [other]]) {
    const command = azureReaderCommand(tenantId.toUpperCase(), [...ids, ids[0].toUpperCase()])
    assert.equal(command.match(/\baz ad sp create-for-rbac\b/g)?.length, 1)
    assert.match(command, /--role\s+["']?Reader\b/)
    assert.doesNotMatch(command, /Owner|Contributor|--password|--client-secret|--client-id/i)
    assert.match(command, /--scopes\b/)
    assert.deepEqual(command.match(/\/subscriptions\/[a-f0-9-]+/gi)?.sort(), ids.map(id => '/subscriptions/' + id).sort())
    assert.match(command, /az account show --query tenantId/)
    assert.ok(command.includes(tenantId) && command.indexOf(tenantId) < command.indexOf('create-for-rbac'))
  }
})

test('Cloud Shell respects the 20-subscription connection limit without silently dropping scopes', () => {
  const ids = Array.from({ length: 20 }, () => randomUUID())
  assert.equal(azureReaderCommand(tenantId, ids).match(/\/subscriptions\//g)?.length, 20)
  assert.equal(azureReaderCommand(tenantId, [...ids, randomUUID()]), '')
})

test('Cloud Shell offers no command for empty selections or malformed tenant and subscription IDs', () => {
  assert.equal(azureReaderCommand(tenantId, []), '')
  for (const invalid of ['', 'not-an-id', 'a'.repeat(36), subscriptionId + '\n', subscriptionId + '; echo extra', '$(echo extra)']) {
    assert.equal(azureReaderCommand(invalid, [subscriptionId]), '')
    assert.equal(azureReaderCommand(tenantId, [subscriptionId, invalid]), '')
  }
})

test('Settings exposes only Veeam application metadata and eligible subscriptions before Azure is connected', async t => {
  const s = fixture(t)
  s.accounts.push({ ...s.accounts[0], applicationId: undefined }, { ...s.accounts[0], tenantId: randomUUID() })
  for (const change of [{ status: 'Disabled' }, { environment: 'China' }, { availability: 'NotAvailable' }]) {
    s.subscriptions.push({ ...s.subscriptions[0], id: randomUUID(), ...change })
  }
  const { body } = await settings('http://lan.example.test')
  assert.equal(body.secure, false)
  assert.deepEqual(body.accounts, [{ accountId, clientId, tenantId, name: 'Backup', subscriptionIds: [subscriptionId] }])
  assert.deepEqual(body.subscriptions, [{ id: subscriptionId, tenantId, name: 'Primary' }])
  assert.equal(body.connection, undefined)
  assert.equal((await actuals()).body.status, 'disconnected')
  assert.equal(s.calls.length, 0)
})

test('Cross-origin, HTTP LAN, stale source, untrusted payload and invalid scope requests fail before credential checks', async t => {
  const s = fixture(t), fields = { reader: s.reader }
  for (const origin of ['', 'null', 'https://other.example.test']) {
    assert.equal((await post('save', fields, { origin, 'x-forwarded-host': 'other.example.test' })).status, 403)
  }
  assert.equal((await post('save', fields, {}, 'http://lan.example.test')).status, 403)
  assert.equal((await post('save', fields, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await post('save', { ...fields, source: s.other.id })).status, 409)
  assert.equal((await actuals(s.other.id)).status, 409)
  for (const change of [{ url: 'https://other.example.test' }, { scopes: [] }, { scopes: [scope, scope] },
    { scopes: [{ subscriptionId, groups: ['test', 'TEST'] }] }, { scopes: [{ subscriptionId, groups: [] }] }]) {
    assert.equal((await save(change)).status, 400)
  }
  assert.equal(s.reads.length, 0)
  assert.equal((await save({ clientId: randomUUID() })).status, 409)
  assert.equal((await save({ scopes: [{ ...scope, subscriptionId: randomUUID() }] })).status, 400)
  assert.equal(s.calls.length, 0)
  assert.equal(fs.existsSync(await file()), false)
})

test('Verified access encrypts credentials, keeps tokens on their intended hosts and reads cached actuals until refreshed', async t => {
  const s = fixture(t)
  const verified = await post('save', { reader: s.reader }, {}, 'http://127.0.0.1:3136')
  assert.deepEqual(verified, { status: 200, body: { costs: 1, hasRows: true, vm: true, network: true } })
  assert.equal(billingCalls(), 1)
  const raw = fs.readFileSync(await file(), 'utf8')
  assert.deepEqual(Object.keys(JSON.parse(raw)), ['encrypted'])
  assert.doesNotMatch(raw, /fixture-secret|Backup|azure-only-token/)
  assert.deepEqual(await reader(await client()), s.reader)
  assert.equal((await settings()).body.connection.clientId, clientId)
  const actual = await actuals()
  assert.equal(actual.body.status, 'ready')
  assert.deepEqual(actual.body.scopes, [{ name: 'Primary', groups: ['Backup'], totals: [{ amount: 4.5, currency: 'USD' }] }])
  assert.equal(actual.body.comparisons[0].reason, 'no-overlap')
  const count = s.calls.length
  assert.deepEqual((await actuals()).body, actual.body)
  assert.equal(billingCalls(), 1, 'opening Cost Atlas should reuse the billing query from Save')
  assert.equal(s.calls.length, count)
  await actuals(s.selected, true)
  assert.equal(billingCalls(), 2)
  assert.equal(s.calls.length, count + 1)
  const [login, billing] = s.calls
  assert.equal(login.hostname, 'login.microsoftonline.com')
  assert.equal(new URLSearchParams(login.body).get('client_secret'), s.reader.secret)
  assert.equal(billing.method, 'POST')
  assert.equal(billing.path, '/subscriptions/' + subscriptionId + '/providers/Microsoft.CostManagement/query?api-version=2025-03-01')
  assert.deepEqual(JSON.parse(billing.body).dataset.filter.dimensions.values, scope.groups)
  assert.ok(s.calls.every(call => call.rejectUnauthorized === true))
  assert.ok(s.calls.slice(1).every(call => call.hostname === 'management.azure.com' &&
    call.headers.Authorization === 'Bearer azure-only-token' && !call.body?.includes(s.reader.secret)))
  assert.ok(s.reads.every(({ url, options }) => url.hostname === s.first.host && options.method === 'GET' &&
    options.headers.Authorization === 'Bearer veeam-only-token' && !options.body && !url.href.includes(s.reader.secret)))
})

test('Actual costs distinguish repository charges from the shared group bill and keep GBP separate from CostUSD', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-19T12:00:00Z') })
  const s = fixture(t)
  const root = '/subscriptions/' + subscriptionId + '/resourceGroups/Backup/providers/'
  const storage = root + 'Microsoft.Storage/storageAccounts/privaterepostore'
  const unrelated = root + 'Microsoft.Compute/virtualMachines/private-production-vm'
  s.discovery = {
    '/api/v10/system/serverInfo': {},
    '/api/v10/workers': [],
    '/api/v10/workers/networkConfiguration': [],
    '/api/v10/repositories': [{ name:'private-repository', azureStorageAccountId:'private-storage-id' }],
    '/api/v10/cloudInfrastructure/storageAccounts': [
      { id:'private-storage-id', resourceId:storage, subscriptionId, resourceGroupName:'Backup' },
    ],
    '/api/v10/policy/slaBased/virtualMachines': [],
    '/api/v10/restorePoints/virtualMachines/diskSnapshots': [],
  }
  s.report = {
    columns:['PreTaxCost', 'CostUSD', 'UsageDate', 'ResourceId', 'Currency'].map(name => ({ name })),
    rows:[
      [1, 1.25, 20261201, storage.toUpperCase(), 'GBP'],
      [2, 2.75, 20261202, storage, 'GBP'],
      [77, 96, 20261202, unrelated, 'GBP'],
    ],
  }
  assert.equal((await save()).status, 200)
  const actual = await actuals()
  assert.equal(actual.status, 200)
  assert.equal(actual.body.status, 'ready')
  const { scopes, comparisons, usdComparison, backup } = actual.body
  assert.deepEqual(scopes[0].totals, [{ currency:'GBP', amount:80 }])
  assert.deepEqual(comparisons.map(({ currency, total }) => [currency, total]), [['GBP', 80]])
  assert.equal(usdComparison.currency, 'USD')
  assert.equal(usdComparison.total, 100)
  assert.equal(backup.partial, false)
  assert.deepEqual(backup.groups, [{ name:'Backup', subscription:'Primary', kinds:['repository'] }])
  assert.equal(backup.matched.currency, 'USD')
  assert.equal(backup.matched.total, 4)
  assert.deepEqual(backup.matched.billed, [{ currency:'GBP', amount:3 }])
  assert.equal(backup.matched.groups.length, 1)
  assert.equal(backup.matched.groups[0].repository, 4)
  assert.equal(backup.matched.groups[0].total, 4)
  const serialized = JSON.stringify(actual.body)
  assert.doesNotMatch(serialized, /private-|privaterepostore|\/subscriptions\/|Microsoft\.Compute|Microsoft\.Storage/i)
  assert.ok(!serialized.toLowerCase().includes(subscriptionId))
  const query = s.calls.find(call => call.path.includes('/Microsoft.CostManagement/query?'))
  const { aggregation, grouping } = JSON.parse(query.body).dataset
  assert.ok(Object.values(aggregation).some(field => field.name === 'CostUSD'))
  assert.ok(grouping.some(field => field.name === 'ResourceId'))
  const reads = discoveryCalls().length
  assert.ok(reads > 0)
  assert.deepEqual(await actuals(), actual)
  assert.equal(billingCalls(), 1)
  assert.equal(discoveryCalls().length, reads)

  s.selected = s.other.id
  assert.equal((await actuals(s.first.id)).status, 409)
  const disconnected = await actuals()
  assert.equal(disconnected.body.status, 'disconnected')
  assert.equal(disconnected.body.backup, undefined)
  assert.equal(discoveryCalls().length, reads)
  assert.equal(billingCalls(), 1)
})

test('Saved charges expire and refresh on the next ordinary Cost Atlas read', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-19T12:00:00Z') })
  fixture(t)
  assert.equal((await save()).status, 200)
  t.mock.timers.tick(4 * 60 * 60_000 - 60_000)
  const original = await actuals()
  assert.equal(original.body.asOf, '2026-12-19T12:00:00.000Z')
  assert.equal(billingCalls(), 1)
  t.mock.timers.tick(2 * 60_000)
  const refreshed = await actuals()
  assert.equal(refreshed.body.asOf, '2026-12-19T16:01:00.000Z')
  assert.equal(billingCalls(), 2)
})

test('A throttled refresh keeps the original charges and timestamp until Azure QPU retry time', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-19T12:00:00Z') })
  const s = fixture(t)
  assert.equal((await save()).status, 200)
  const original = await actuals()
  assert.equal(original.body.scopes[0].totals[0].amount, 4.5)
  t.mock.timers.tick(30_000)
  s.billingStatus = 429
  s.billingHeaders = { 'x-ms-ratelimit-microsoft.costmanagement-qpu-retry-after': '137' }
  const limited = await actuals(s.selected, true)
  assert.equal(limited.status, 200)
  assert.equal(limited.body.status, 'ready')
  assert.equal(limited.body.retryAt, '2026-12-19T12:02:47.000Z')
  assert.equal(limited.body.asOf, original.body.asOf)
  assert.deepEqual(limited.body.scopes, original.body.scopes)
  assert.deepEqual(limited.body.comparisons, original.body.comparisons)
  assert.equal(billingCalls(), 2)
  s.billingStatus = 200
  t.mock.timers.tick(136_000)
  assert.deepEqual(await actuals(), limited)
  assert.deepEqual(await actuals(s.selected, true), limited)
  assert.equal(billingCalls(), 2)
  t.mock.timers.tick(2_000)
  const recovered = await actuals(s.selected, true)
  assert.equal(recovered.body.status, 'ready')
  assert.equal(recovered.body.retryAt, undefined)
  assert.equal(recovered.body.asOf, '2026-12-19T12:02:48.000Z')
  assert.equal(billingCalls(), 3)
})

test('A throttled appliance without cached charges cannot borrow them from the same reader on another source', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-19T12:00:00Z') })
  const s = fixture(t)
  assert.equal((await save()).status, 200)
  const original = await actuals()
  s.selected = s.other.id
  // An existing connection at process startup has credentials but no in-memory charges.
  await storeReader(await client(), s.reader)
  s.billingStatus = 429
  s.billingHeaders = { 'retry-after': '90' }
  const limited = await actuals()
  assert.equal(limited.status, 200)
  assert.equal(limited.body.source, s.other.id)
  assert.equal(limited.body.status, 'throttled')
  assert.equal(limited.body.retryAt, '2026-12-19T12:01:30.000Z')
  assert.equal(limited.body.scopes, undefined)
  assert.equal(limited.body.asOf, undefined)
  assert.deepEqual(await actuals(s.selected, true), limited)
  s.selected = s.first.id
  assert.deepEqual(await actuals(), original)
  assert.equal(billingCalls(), 2)
})

test('A billing permission denial clears old charges even if the following request is throttled', async t => {
  const s = fixture(t)
  assert.equal((await save()).status, 200)
  assert.equal((await actuals()).body.status, 'ready')
  s.billingStatus = 403
  const denied = await actuals(s.selected, true)
  assert.equal(denied.status, 502)
  assert.equal(denied.body.scopes, undefined)
  s.billingStatus = 429
  const limited = await actuals()
  assert.equal(limited.status, 200)
  assert.equal(limited.body.status, 'throttled')
  assert.equal(limited.body.scopes, undefined)
  assert.equal(billingCalls(), 3)
})

test('Failed replacement and source changes cannot overwrite or expose another reader', async t => {
  const s = fixture(t)
  assert.equal((await save()).status, 200)
  const location = await file(), encrypted = fs.readFileSync(location, 'utf8')
  s.loginError = true
  assert.equal((await save({ secret: 'fixture-secret-replacement' })).status, 502)
  s.loginError = false
  s.billingStatus = 403
  assert.equal((await save()).status, 502)
  s.billingStatus = 200
  s.beforeBill = () => { s.selected = s.other.id }
  assert.equal((await save()).status, 409)
  assert.equal(fs.readFileSync(location, 'utf8'), encrypted)
  assert.equal((await actuals()).body.status, 'disconnected')
  fs.copyFileSync(location, await file())
  assert.equal((await settings()).status, 503)
  s.selected = s.first.id
  s.first.username = 'another-operator'
  assert.equal((await actuals()).body.status, 'disconnected')
})

test('204 means no charges reported, partial billing fails closed and disconnect removes cached access', async t => {
  const s = fixture(t)
  s.billingStatus = 204
  assert.equal((await save()).body.hasRows, false)
  const actual = await actuals()
  assert.deepEqual(actual.body.comparisons, [])
  assert.deepEqual(actual.body.scopes[0].totals, [])
  assert.equal(billingCalls(), 1, 'a verified 204 is a real empty billing result')
  s.billingStatus = 200
  s.more = 'https://other.example.test'
  assert.equal((await actuals(s.selected, true)).status, 502)
  assert.equal((await post('remove')).status, 200)
  assert.equal(fs.existsSync(await file()), false)
  assert.equal((await actuals()).body.status, 'disconnected')
})

test('Dedicated VM-only application requires verified power access and never queries billing', async t => {
  const s = fixture(t)
  const options = { accountId: undefined, clientId: randomUUID(), costs: false, confirmed: false }
  s.vm.isDeleted = true
  assert.equal((await save(options)).status, 403)
  s.vm.isDeleted = false
  assert.equal((await save(options)).status, 200)
  assert.equal((await actuals()).body.status, 'disabled')
  assert.equal((await post('check')).body.vm, true)
  assert.equal(s.calls.some(call => call.path.includes('Microsoft.CostManagement')), false)
  assert.equal(discoveryCalls().length, 0)
})

test('A restricted reader can pass on a second VM and a revoked account no longer provides power',async t=>{
  const s=fixture(t)
  const vm={...s.vm,name:'Machine',resourceGroupName:'Prod',privateIP:'10.0.0.1'}
  s.inventory=[{...vm,name:'Other',resourceGroupName:'Other',azureId:vmId.replace('Prod','Other').replace('Machine','Other')},vm]
  const result=await save({costs:false,confirmed:false,scopes:[{subscriptionId,groups:[]}]})
  assert.equal(result.status,200)
  assert.equal(result.body.vm,true)
  const {vmRuntime}=require('../lib/server/azure-vm-runtime.ts')
  const placement={name:'Machine',resourceGroup:'Prod',subscriptionId}
  assert.equal((await vmRuntime(await client(),placement)).powerState.value,'Running')
  s.accounts[0].subscriptionIds=[]
  const count=s.calls.length
  const onlyInventory=await vmRuntime(await client(),placement)
  assert.equal(onlyInventory.powerState,undefined)
  assert.deepEqual(onlyInventory.privateIps.value,['10.0.0.1'])
  assert.equal(s.calls.length,count)
})
