// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)

const { backupSpend, usdComparison } = require('../lib/vbazure/backup-spend.ts')
const east = { subscriptionId:'aaaaaaaa-0000-4000-8000-000000000001', name:'East', groups:['Vault'] }
const west = { subscriptionId:'bbbbbbbb-0000-4000-8000-000000000002', name:'West', groups:['Vault'] }
const guid = 'deafbeef-1234-4567-8123-0123456789ab'
const vm = 'Microsoft.Compute/virtualMachines/'
const disk = 'Microsoft.Compute/disks/'
const snapshot = 'Microsoft.Compute/snapshots/'
const storage = 'Microsoft.Storage/storageAccounts/'
const ip = 'Microsoft.Network/publicIPAddresses/'
const day = n => '2026-03-0' + n
const sample = (n, currency = 'USD') => ({ date:day(n), complete:true, unpricedPolicies:0, rows:[{ total:310, currency }] })

function resource(kind, path, scope = east, group = 'Vault') {
  const subscriptionId = scope.subscriptionId
  const resourceId = path && '/subscriptions/' + subscriptionId + '/resourceGroups/' + group + '/providers/' + path
  return { kind, group, subscriptionId, resourceId }
}
function line(item, actual, n = 1, extra = {}) {
  return { resourceId:item.resourceId, date:day(n), actual, currency:'USD', ...extra }
}
function bill(...lines) {
  const days = new Map()
  for (const { date, currency, actual } of lines) {
    const key = date + currency
    days.set(key, { date, currency, actual:(days.get(key)?.actual ?? 0) + actual })
  }
  return { from:day(1), to:day(5), resourceGroups:['Vault'], days:[...days.values()], lines }
}
const discovered = (...resources) => ({ partial:false, resources })
const worker = resource('worker', vm + 'current-worker')
const point = resource('snapshot', snapshot + 'retained')
const appliance = resource('appliance', vm + 'appliance')

test('Exact worker and snapshot costs exclude the appliance, protected VM, its disk and unattributed charges', () => {
  const data = bill(
    line(worker, 6, 1, { resourceId:worker.resourceId.toUpperCase() }), line(worker, -1),
    line(point, 2), line(appliance, 40, 3), line(resource('source', vm + 'production'), 100),
    line(resource('source', disk + 'production-os'), 50), line({ resourceId:'' }, 7),
  )
  const result = backupSpend([data], [east], discovered(worker, point, worker, appliance), [sample(1)], false)
  assert.equal(result.matched.total, 7)
  assert.equal(result.matched.appliance, 40)
  assert.equal(result.matched.latest, day(1))
  assert.deepEqual(result.matched.billed, [{ currency:'USD', amount:7 }])
  assert.deepEqual(result.matched.groups, [{ worker:5, snapshot:2, appliance:40, total:7 }])
  assert.equal(result.withNames, undefined)
  assert.equal(result.namedAmount, undefined)
  const onlyAppliance = backupSpend([bill(line(appliance, 40))], [east], discovered(appliance), [], false)
  assert.equal(onlyAppliance.matched.total, null)
  assert.deepEqual(onlyAppliance.matched.billed, [])
})

test('Optional name matches cover deleted workers and expired snapshots without changing the exact total', () => {
  const name = 'VBA-' + guid
  const ephemeral = [
    vm + name, disk + name + '_disk2_' + guid.replaceAll('-', ''), disk + name + '_OS__1_' + guid,
    ip + name + '-pip', snapshot + 'Veeam.Snapshot.' + guid, snapshot + 'Veeam.Snapshot.' + guid.replaceAll('-', ''),
  ]
  const data = bill(line(worker, 2), ...ephemeral.map(path => line(resource('expired', path), 1)))
  const result = backupSpend([data], [east], discovered(worker, resource('snapshot')), [sample(1)], false)
  assert.equal(result.matched.total, 2)
  assert.equal(result.matched.window.actual, 2)
  assert.equal(result.namedAmount, 6)
  assert.equal(result.withNames.total, 8)
  assert.equal(result.withNames.window.actual, 8)
  assert.deepEqual(result.withNames.groups, [{ worker:6, snapshot:2, total:8 }])
  assert.doesNotMatch(JSON.stringify(result), /\/subscriptions\/|current-worker|Veeam\.Snapshot|VBA-/i)
})

test('Worker prefixes, unrelated providers, protected disks and names outside an observed kind and group never qualify', () => {
  const name = 'vba-' + guid
  const rejected = [
    vm + 'vba-production', vm + name + '-clone', disk + name + '_data', storage + name,
    vm + name + '/extensions/agent', snapshot + 'veeam.snapshot.' + guid, ip + name + '-other',
  ].map(path => line(resource('source', path), 10))
  rejected.push(line(resource('source', vm + name, east, 'Unobserved'), 20))
  const report = backupSpend([bill(...rejected)], [{ ...east, groups:[] }], discovered(worker), [], false)
  assert.equal(report.withNames, undefined)
  assert.equal(report.matched.total, null)
  const snapshots = ['production', 'veeam.snapshot.invalid', 'veeam.snapshot.' + guid + '-copy']
  const data = bill(...snapshots.map(s => line(resource('source', snapshot + s), 100)))
  assert.equal(backupSpend([data], [east], discovered(point), [], false).withNames, undefined)
})

test('Same group and resource names stay distinct by subscription and only shared completed UTC days are compared', () => {
  const second = resource('worker', vm + 'current-worker', west, 'VAULT')
  const excluded = resource('worker', vm + 'unselected', west, 'Other')
  const inventory = discovered(worker, second, excluded)
  const spends = [
    bill(line(worker, 4), line(worker, 2, 2), line(worker, 8, 3), line(worker, 40, 5)),
    bill(line(second, 5), line(second, 7, 3), line(second, 30, 5), line(excluded, 500), line(worker, 1000)),
  ]
  const history = [sample(1), sample(2), sample(3), sample(5)]
  const result = backupSpend(spends, [east, west], inventory, history, false)
  assert.deepEqual(result.groups.map(g => g.subscription), ['East', 'West'])
  assert.deepEqual(result.matched.groups.map(g => g.total), [54, 42])
  assert.deepEqual(result.matched.window, { matchedDays:2, actual:24, estimate:20, start:day(1), end:day(3) })
  assert.equal(result.confirmed, false)
  assert.ok(!('delta' in result.matched.window) && !('ratio' in result.matched.window))
})

test('Partial discovery and aggregate-only bills cannot show a comparison or present missing evidence as zero', () => {
  const data = bill(line(worker, 0))
  const incomplete = backupSpend([data], [east], { partial:true, resources:[worker] }, [sample(1)], false)
  assert.equal(incomplete.partial, true)
  assert.equal(incomplete.matched.total, 0)
  assert.equal(incomplete.matched.window, undefined)
  const aggregate = backupSpend([{ ...data, lines:undefined }], [east], discovered(worker), [sample(1)], false)
  assert.equal(aggregate.partial, true)
  assert.equal(aggregate.detailed, false)
  assert.equal(aggregate.matched.total, null)
  assert.equal(aggregate.matched.window, undefined)
})

test('USD comparison uses provider amounts per charge while native GBP and automatic scope remain distinct', () => {
  const data = bill(line(worker, 2, 1, { currency:'GBP', usd:3 }), line(point, 4, 1, { currency:'GBP', usd:5 }))
  const inventory = discovered(worker, point)
  const gbp = backupSpend([data], [east], inventory, [sample(1, 'GBP')], false)
  assert.equal(gbp.matched.currency, 'GBP')
  assert.equal(gbp.matched.total, 6)
  const usd = backupSpend([data], [east], inventory, [sample(1)], false)
  assert.equal(usd.matched.currency, 'USD')
  assert.equal(usd.matched.total, 8)
  assert.deepEqual(usd.matched.billed, [{ currency:'GBP', amount:6 }])
  const unconfirmed = usdComparison([data], [sample(1)], false)
  assert.equal(unconfirmed.reason, 'unconfirmed')
  assert.equal(unconfirmed.delta, null)
  const confirmed = usdComparison([data], [sample(1)], true)
  assert.equal(confirmed.actual, 8)
  assert.equal(confirmed.estimate, 10)
  assert.equal(confirmed.delta, -2)
  assert.equal(usdComparison([bill(line(worker, 8))], [sample(1)], true), undefined)
})

test('Missing USD amounts never trigger an inferred exchange rate or a partial currency comparison', () => {
  const data = bill(line(worker, 2, 1, { currency:'GBP', usd:3 }), line(point, 4, 1, { currency:'GBP' }))
  const result = backupSpend([data], [east], discovered(worker, point), [sample(1)], false)
  assert.equal(result.matched.currency, 'GBP')
  assert.equal(result.matched.total, 6)
  assert.deepEqual(result.matched.window, { reason:'currency' })
  assert.equal(usdComparison([data], [sample(1)], true), undefined)
  assert.equal(usdComparison([{ ...data, lines:undefined }], [sample(1)], true), undefined)
  const repo = resource('repository', storage + 'repo', west)
  const mixed = backupSpend([data, bill(line(repo, 20))], [east, west], discovered(worker, point, repo), [sample(1)], false)
  assert.equal(mixed.partial, true)
  assert.equal(mixed.matched.window, undefined)
})

test('Unpriced name matches cannot change the currency or the comparison for known resources', () => {
  const possible = resource('expired', vm + 'VBA-' + guid)
  const data = bill(line(worker, 3, 1, { currency:'GBP', usd:4 }), line(possible, 40, 1, { currency:'GBP' }))
  const result = backupSpend([data], [east], discovered(worker), [sample(1)], false)
  assert.equal(result.matched.currency, 'USD')
  assert.equal(result.matched.window.actual, 4)
  assert.equal(result.withNames, undefined)
})
