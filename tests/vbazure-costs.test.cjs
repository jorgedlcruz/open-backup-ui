// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)

const { collectAzureCosts } = require('../lib/vbazure/cost-collect.ts')
const { costSummary, costTotalsByCurrency } = require('../lib/vbazure/costs.ts')
const { costRegion, regionAnchor } = require('../lib/vbazure/cost-regions.ts')
const filters = { currency: 'USD', regions: [], policies: [], search: '' }
const classic = { id: 'vm', name: 'Windows', mode: 'Classic', type: 'Virtual machine', path: '/policies/virtualMachines', enabled: true }
const sla = { ...classic, id: 'sla', name: 'Gold', mode: 'SLA', path: '/policy/slaBased/virtualMachines' }
const price = (value, type = 'Valid') => ({ pricePerMonth: { type, value } })
const page = results => Response.json({ totalCount: results.length, results })

test('estimators retain policy scope and use resource hashes for overlapping assignments and same-name VMs', async () => {
  const calls = []
  const client = { async request(path, init) {
    const policy = path.startsWith(sla.path) ? sla : classic
    if (path.endsWith('/' + policy.id)) return Response.json({
      id: policy.id, name: policy.name, isEnabled: true, dailySchedule: { days: 2 },
      slaPolicyTemplateId: 'template', storagePolicyTemplateId: 'storage', createdBy: 'private metadata',
    })
    if (path.endsWith('/regions?Limit=-1')) return page([{ id: 'ukwest' }, { id: 'westus3' }, { id: 'eastus2' }])
    if (path.endsWith('/selectedItems?Limit=-1')) return page([{ subscription: { id: 'subscription', name: 'Display name' } }])
    if (path.endsWith('/excludedItems?Limit=-1')) return page([{ tag: { name: 'Skip', value: 'yes' } }])
    assert.equal(path, policy.path + '/estimateCost?Limit=-1')
    assert.equal(init.method, 'POST')
    assert.deepEqual(init.body.selectedItems, { subscriptions: [{ subscriptionId: 'subscription' }] })
    assert.deepEqual(init.body.excludedItems, { tags: [{ name: 'Skip', value: 'yes' }] })
    assert.deepEqual(init.body.regions, [{ regionId: 'ukwest' }, { regionId: 'westus3' }, { regionId: 'eastus2' }])
    assert.equal(init.body.createdBy, undefined)
    if (policy === sla) {
      assert.equal(init.body.slaPolicyTemplateId, 'template')
      assert.equal(init.body.storagePolicyTemplateId, 'storage')
      assert.equal(init.body.dailySchedule, undefined)
    } else {
      assert.deepEqual(init.body.dailySchedule, { days: 2 })
    }
    calls.push(path)
    const row = { name: 'web-01', protectedItemHashId: policy.id, totalPerMonth: price(policy === sla ? 3.46 : 29.44) }
    return Response.json({ metadata: { currencyIsoCode: 'USD' }, results: [row, row] })
  } }
  const objects = [{ id: 'objectA', resourceId: 'vm', region: 'ukwest' }, { id: 'objectB', resourceId: 'sla', region: 'West US 3' }]
  const { estimates } = await collectAzureCosts(client, { objects, policies: [classic, sla, sla] })
  assert.equal(calls.length, 2)
  const summary = costSummary(estimates, filters)
  assert.equal(summary.total, 32.9)
  assert.equal(summary.objectCount, 2)
  assert.deepEqual(summary.entries.map(entry => entry.row.objectId), ['objectA', 'objectB'])
  assert.deepEqual(summary.regions.map(r => r.name), ['UK West', 'West US 3'])
  assert.equal(costSummary(estimates, { ...filters, policies: ['sla'] }).total, 3.46)
  assert.equal(costSummary(estimates, { ...filters, regions: ['UK West'] }).total, 29.44)
  assert.equal(costSummary(estimates, { ...filters, search: 'Gold', regions: ['UK West'] }).total, null)
})

test('unknown costs remain unknown, zero stays zero and currency totals are kept separate', async () => {
  const client = { async request(path) {
    if (path.endsWith('/vm')) return Response.json({ id: 'vm', isEnabled: true })
    if (path.includes('estimateCost')) return Response.json({
      metadata: { currencyIsoCode: 'usd' },
      results: [
        { name: 'one', protectedItemHashId: 'a', totalPerMonth: price(0, 'Unknown'), snapshotCost: price(3) },
        { name: 'two', protectedItemHashId: 'b', totalPerMonth: price(0), snapshotCost: price(0) },
      ],
    })
    return page([])
  } }
  const { estimates } = await collectAzureCosts(client, { objects: [], policies: [classic] })
  const summary = costSummary(estimates, filters)
  assert.equal(summary.total, 0)
  assert.equal(summary.unknown, 1)
  assert.equal(summary.costs.snapshotCost, 0)
  assert.equal(summary.regions[0].name, 'Unassigned')
  assert.equal(costSummary(estimates, { ...filters, search: 'one' }).total, null)
  const euros = { ...estimates[0], currency: 'EUR', rows: [{ id: 'three', total: 5, costs: {}, region: 'France Central' }] }
  assert.deepEqual(costTotalsByCurrency({ estimates: [...estimates, euros] }).map(r => [r.currency, r.total]), [['USD', 0], ['EUR', 5]])
  assert.equal(regionAnchor('unrecognised region'), null)
  assert.equal(costRegion('West US 3'), 'West US 3')
  assert.deepEqual(regionAnchor('West US 3'), regionAnchor('westus3'))
})

test('disabled or unsupported policies never call the appliance and failed estimates are isolated', async () => {
  const visited = []
  const client = { async request(path) {
    visited.push(path)
    return new Response('private backend diagnostic', { status: 403 })
  } }
  const policies = [classic, { ...sla, enabled: false }, { ...classic, id: 'network', path: '/policy/vnet' }]
  const { estimates } = await collectAzureCosts(client, { objects: [], policies })
  assert.ok(visited.every(path => path.startsWith(classic.path + '/vm')))
  assert.equal(estimates.length, 3)
  assert.match(estimates[0].issue, /403/)
  assert.doesNotMatch(JSON.stringify(estimates), /private backend diagnostic/)
  assert.match(estimates[1].issue, /Disabled/)
  assert.match(estimates[2].issue, /unavailable/)
})
