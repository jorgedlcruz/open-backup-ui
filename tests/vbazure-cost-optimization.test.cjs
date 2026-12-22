// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)

const { optimizationRows } = require('../lib/vbazure/cost-optimization.ts')
const { costRetention } = require('../lib/vbazure/cost-retention.ts')
const { collectAzureCosts } = require('../lib/vbazure/cost-collect.ts')
const filters = { currency: 'USD', regions: [], policies: [], search: '' }
const price = (region, total, costs = {}) => ({ id: region, region, total, costs })
const policy = {
  id: 'vm', name: 'Production', currency: 'USD', mode: 'Classic', enabled: true,
  path: '/policies/virtualMachines', type: 'Virtual machine',
  retention: { archiveConfigured: false, snapshots: [], longTermBackup: 'Yearly · 5 years' },
  rows: [price('UK West', 25, { snapshotCost: 5, backupCost: 20 }), price('East US', 5, { backupCost: 4 })],
}

test('optimization ranks monthly amounts within the exact Cost Atlas selection', () => {
  const sample = [policy, { ...policy, id: 'dev', name: 'Other', rows: [price('UK West', 20)] },
    { ...policy, id: 'other', currency: 'EUR' }]
  const rows = optimizationRows(sample, filters)
  assert.deepEqual(rows.map(r => [r.policy.name, r.total, r.share]), [['Production', 30, .6], ['Other', 20, .4]])
  assert.equal(rows[0].snapshot, null)
  assert.equal(rows[0].reviewArchive, true)
  assert.equal(rows[1].reviewArchive, false)
  const scoped = optimizationRows(sample, { ...filters, search: 'UK', policies: ['vm'] })
  assert.equal(scoped.length, 1)
  assert.equal(scoped[0].snapshot, 5)
  assert.equal(scoped[0].total, 25)
  assert.equal(scoped[0].share, 1)
  assert.deepEqual(optimizationRows(sample, { ...filters, search: 'production', regions: ['South'] }), [])
})

test('partial prices, archive costs in another region, missing schedules and configured archives suppress reviews', () => {
  for (const extra of [
    { issue: 'incomplete' }, { retention: {} }, { retention: { ...policy.retention, archiveConfigured: true } },
    { rows: [policy.rows[0], price('UK West', null)] },
    ...[2, null].map(archiveCost => ({ rows: [policy.rows[0], price('East US', 10, { archiveCost })] })),
  ]) {
    const [row] = optimizationRows([{ ...policy, ...extra }], { ...filters, regions: ['UK West'] })
    assert.equal(row.reviewArchive, false)
  }
  assert.deepEqual(optimizationRows([{ ...policy, rows: [price('East US', null)] }], filters), [])
})

test('classic snapshots stay counts and archive review uses explicit backup retention', () => {
  const read = days => costRetention({
    isArchiveBackupConfigured: false, dailySchedule: {
      snapshotSchedule: { snapshotsToKeep: 182, serviceAccount: 'private' },
      backupSchedule: { retention: { timeRetentionDuration: days, retentionDurationType: 'Days' } },
    },
  }, 'Classic', undefined, [{ type: 'SnapshotsRetentionAffectsTrafficCosts' }])
  assert.deepEqual(read(179), { snapshots: ['Daily · 182 snapshots'], snapshotWarning: true, archiveConfigured: false })
  assert.equal(read(180).longTermBackup, 'Daily · 180 days')
  assert.equal(costRetention({ yearlySchedule: { retentionYearsCount: 3 } }, 'Classic', undefined, []).longTermBackup, 'Yearly · 3 years')
})

test('shared SLA templates resolve once and only enabled retention settings leave the collector', async () => {
  const template = '11111111-2222-4333-8444-555555555555'
  const jobs = ['a', 'b'].map(id => ({ ...policy, id, mode: 'SLA', path: '/policy/slaBased/virtualMachines' }))
  let calls = 0, denied = false
  const client = { async request(path) {
    if (path === '/policyTemplates/slaTemplate/' + template) {
      calls++
      if (denied) return new Response('private', { status: 403 })
      return Response.json({ id: template, slaConfiguration: {
        snapshot: { daily: { scheduleEnabled: true, storeFor: 7, storeForUnit: 'Day', note: 'private' },
          weekly: { scheduleEnabled: false, storeFor: 8, storeForUnit: 'Week' } },
        backup: { archive: { scheduleEnabled: false },
          monthly: { scheduleEnabled: true, storeFor: 6, storeForUnit: 'Month' } },
      } })
    }
    if (path.includes('/estimateCost?')) return Response.json({ metadata: { currencyIsoCode: 'USD' },
      results: [{ totalPerMonth: { pricePerMonth: { value: 1, type: 'Valid' } } }] })
    if (path.endsWith('?Limit=-1')) return Response.json({ results: [] })
    return Response.json({ id: path.split('/').pop(), isEnabled: true, slaPolicyTemplateId: template })
  } }
  const load = () => collectAzureCosts(client, { policies: jobs, objects: [] })
  const priced = await load()
  assert.equal(calls, 1)
  assert.doesNotMatch(JSON.stringify(priced), /private|11111111-/)
  for (const item of priced.estimates) assert.deepEqual(item.retention, {
    snapshots: ['Daily · 7 days'], longTermBackup: 'Monthly · 6 months', archiveConfigured: false,
  })
  denied = true
  for (const item of (await load()).estimates) {
    assert.deepEqual(item.retention, { snapshots: [] })
    assert.equal(item.rows[0].total, 1)
  }
})
