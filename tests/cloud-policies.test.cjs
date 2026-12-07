// Open Backup UI v1.4.0
const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, file)
const { loadCloudPolicies } = require('../lib/cloud-policies/load.ts')
const { availableActions } = require('../lib/cloud-policies/model.ts')
const { policyDetailHref, policyOutcomes, policyStateLabel } = require('../lib/cloud-policies/model.ts')
const { loadPolicySetup } = require('../lib/cloud-policies/setup.ts')

const row = i => ({
  id: '01234567-cdef-4567-89ab-' + String(i).padStart(12, '0'), name: 'Cloud policy ' + i,
  policyType: 'Aws_EC2', isEnabled: true, appliance: { name: 'Test appliance', type: 'Aws', tag: 'test' },
})
function list(rows, expected, perPage = 20) {
  return async (path, { method, body }) => {
    assert.equal(path, '/private-api/v1/publicCloud/policies/' + expected)
    assert.equal(method, 'POST')
    return { data: rows.slice(body.skip, body.skip + perPage), pagination: { skip: body.skip, total: rows.length } }
  }
}
test('uses the next actual offset and finds a later policy by its VBR ID', async () => {
  const rows = [row(1), row(2), { ...row(3), protectedInstancesCount: 0 }]
  const send = list(rows, 'scheduleBased', 1)
  assert.equal((await loadCloudPolicies(send, 'schedule-based', 'Daily')).length, 3)
  const [details] = await loadCloudPolicies(send, 'schedule-based', 'Daily', rows[2].id)
  assert.equal(details.protectedCount, 0)
  assert.equal(details.excludedCount, undefined)
  await assert.rejects(loadCloudPolicies(send, 'schedule-based', 'Daily', row(4).id), { status: 404 })
})
test('measured zero and unavailable SLA are distinct and the chosen reporting period reaches VBR', async () => {
  const send = async (path, options) => {
    assert.equal(options.body.filters.slaReportingSettings.scheduleType, 'Weekly')
    return list([{ ...row(1), snapshotStatus: { status:'MissedSla', sla:0 }, archiveStatus: { status:'NotAvailable' } }], 'slaBased')(path, options)
  }
  const [item] = await loadCloudPolicies(send, 'sla-based', 'Weekly')
  assert.deepEqual(item.tiers.map(tier => tier.sla), [0, undefined])
})
test('schedule mode preserves independent tier outcomes, dates and the provider policy ID for Protected Data', async () => {
  const input = { ...row(1), uniqueId:row(12).id, protectedInstancesCount:0, policyStatus:'Warning',
    snapshotStatus:'Success', backupStatus:'Warning', archiveStatus:'NotConfigured', backupToRepositoryStatus:'NotSupported',
    latestRunTime:'2026-12-01T00:00:13Z', nextRunTime:'2026-12-02T00:00:00Z' }
  const [policy] = await loadCloudPolicies(list([input], 'scheduleBased'),'schedule-based','Daily')
  assert.equal(policy.uniqueId,input.uniqueId)
  assert.notEqual(policy.uniqueId,policy.id)
  assert.equal(policy.protectedCount,0)
  assert.equal(policy.nextRun,input.nextRunTime)
  assert.equal(policy.lastRun,input.latestRunTime)
  assert.deepEqual(policyOutcomes(policy,'schedule-based'),['Warning'])
  assert.deepEqual(policy.tiers.map(x=>[x.name,x.status]), [
    ['Snapshot','Success'],['Backup','Warning'],['Archive','NotConfigured'],['Backup to repository','NotSupported'],
  ])
  assert.notEqual(policyStateLabel('NotSupported'),policyStateLabel('NotConfigured'))
})
test('SLA results retain each measurement, absent replica evidence and original reporting window in detail links', async () => {
  const input = { ...row(1), policyType:'Azure_VmSla', priority:1, snapshotStatus:{status:'MetSla',sla:100},
    backupStatus:{status:'MissedSla',sla:46}, archiveStatus:{status:'NeverStarted'} }
  const [policy] = await loadCloudPolicies(list([input],'slaBased'),'sla-based','Monthly')
  assert.deepEqual(policyOutcomes(policy,'sla-based'),['MetSla','MissedSla','NeverStarted'])
  assert.deepEqual(policy.tiers.map(tier=>[tier.name,tier.status,tier.sla]),[
    ['Snapshot','MetSla',100],['Backup','MissedSla',46],['Archive','NeverStarted',undefined],
  ])
  assert.equal(policy.tiers.find(tier=>tier.name==='Replica'),undefined)
  assert.equal(policyDetailHref('sla-based','Monthly',policy.id),'/vbr/jobs/cloud-policies/sla-based/'+policy.id+'?period=Monthly')
  assert.equal(policy.uniqueId,undefined)
})
test('fails visibly on repeated pages or missing records rather than reporting a smaller collection', async () => {
  await assert.rejects(loadCloudPolicies(async (_path, {body}) => ({
    data: [row(1)], pagination: { skip: body.skip, total: 2 },
  }), 'schedule-based', 'Daily'), {status:409})
  await assert.rejects(loadCloudPolicies(async () => ({ data: [], pagination: { skip: 0, total: 2 } }), 'schedule-based', 'Daily'), {status:502})
})
test('manual policy controls follow VBR job state and policy mode', () => {
  assert.deepEqual(availableActions({result:'Running',enabled:true}, 'schedule-based'), ['stop','disable'])
  assert.deepEqual(availableActions({result:'Stopping',enabled:true}, 'schedule-based'), ['disable'])
  assert.deepEqual(availableActions({result:'Success',enabled:false}, 'schedule-based'), ['start','enable'])
  assert.deepEqual(availableActions({enabled:true}, 'sla-based'), ['disable'])
})
test('the inline chooser shows configured providers, separates SLA, and excludes built-in network policies', async () => {
  const aws = workloadType => ({ workloadType, platform:'Aws', workloadGroup:'VirtualMachines' })
  const send = async (path, options) => {
    if (path.endsWith('/appliances')) {
      assert.equal(options.method, 'POST')
      return [{ tag:'test',type:'Aws' }]
    }
    assert.equal(path, '/private-api/v1/publicCloud/availableWorkloads')
    return { data: [aws('Aws_EC2'), aws('Aws_EC2'), aws('Aws_VPC'), aws('Aws_Ec2SlaBased'),
      { ...aws('Google_Instance'), platform:'Google' }] }
  }
  const setup = await loadPolicySetup(send, 'schedule-based')
  assert.equal(setup.appliances[0].name, 'test')
  assert.deepEqual(setup.workloads.map(x => x.workloadType), ['Aws_EC2'])
  assert.deepEqual((await loadPolicySetup(send, 'sla-based')).workloads.map(x => x.workloadType), ['Aws_Ec2SlaBased'])
})
