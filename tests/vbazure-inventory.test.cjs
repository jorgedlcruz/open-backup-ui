// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)
const { collectAzureInventory } = require('../lib/vbazure/collect.ts')
const { collectAzureSession } = require('../lib/vbazure/collect-session.ts')

const now = new Date(Date.now() - 60000).toISOString()
const daysAgo = day => new Date(Date.now() - day * 86400000).toISOString()
const regular = { id: 'daily', name: 'Daily', isEnabled: true, dailySchedule: { snapshotSchedule: {} } }
const sla = { id: 'gold', name: 'Gold', isEnabled: true, isBackupConfigured: true, slaPolicyTemplateId: 'plan' }
const vmA = { id: 'vm-a', name: 'Same name', region: { name: 'UK West' }, totalSizeInGB: 3 }
const vmB = { id: 'vm-b', name: 'Same name', regionName: 'West US 3' }
const session = {
  id: 'run', executionStartTime: now, executionStopTime: now, status: 'Warning', type: 'PolicyBackup',
  backupJobInfo: { policyId: sla.id, policyType: 'ProtectionVmPolicy', protectedInstancesCount: 1 },
}
const point = { id: 'point', resourceHashId: vmA.id, pointInTime: now, backupDestination: 'AzureBlob', jobSessionId: 'run' }

function appliance(extra = {}) {
  const feeds = {
    '/license': { licenseType: 'ExternalVbr', totalInstancesUses: 2, instances: 0, email: 'private', licenseId: 'unrelated' },
    '/overview/protectedWorkloads': { virtualMachinesTotalCount: 3, virtualMachinesProtectedCount: 2 },
    '/overview/sessionsSummary': { latestSessionsSuccessCount: 1, latestSessionsWarningCount: 2 },
    '/overview/storageUsage': { totalUsage: 1234, hotUsage: 1000, archiveUsage: 234 },
    '/overview/statistics': { snapshotsCount: 1, backupsCount: 2 },
    '/workers/statistics': { countOfWorkers: 2, runningWorkers: 1 },
    '/overview/bottlenecksOverview': { workerWaitTimeState: 'Optimized' },
    '/policy/vnet': { id: 'factory', isEnabled: false, usn: 0, isScheduleConfigured: true, backupIntervalHours: 1 },
    '/policies/virtualMachines': [regular],
    '/policies/virtualMachines/protectedItems': [{ resourceId: vmA.id, policyId: regular.id }, { resourceId: vmB.id, policyId: regular.id }],
    '/policy/slaBased/virtualMachines': [sla],
    '/policy/slaBased/virtualMachines/protectedItems': [{ resourceId: vmA.id, policyId: sla.id }],
    '/policy/slaBased/virtualMachines/slaReport': [{ id: sla.id, backupSlaReport: { status: 'MetSla', achievedSlaPercent: 100 } }],
    '/policyTemplates/slaTemplate': [{ id: 'plan', name: 'Gold template' }],
    '/protectedItem/virtualMachines': [vmA, vmB],
    '/restorePoints/virtualMachines': [point, point, { ...point, id: 'archived', accessTier: 'Archive' },
      { ...point, id: 'snapshot', backupDestination: 'Snapshot', pointInTime: daysAgo(15) }],
    '/jobSessions': [session, { ...session, id: 'idle', status: 'Success', backupJobInfo: { ...session.backupJobInfo, protectedInstancesCount: 0 } }],
    '/jobSessions/run/protectedItems': [{ resource: { id: vmA.id }, runs: [
      { startTime: now, jobSessionId: 'run', status: 'Success', rates: { transferredDataBytes: 15 } },
    ] }],
    ...extra,
  }
  const calls = []
  const read = async (path, query = {}) => {
    assert.ok(path.startsWith('/api/v10/'))
    const endpoint = path.slice('/api/v10'.length)
    calls.push({ endpoint, query })
    const data = feeds[endpoint] ?? []
    if (data instanceof Error) throw data
    if (!Array.isArray(data)) return data
    // Deliberately cap pages below the requested limit.
    const offset = query.Offset
    return { offset, limit: 1, totalCount: data.length, results: data.slice(offset, offset + 1) }
  }
  return { calls, read }
}

test('Azure inventory joins classic and SLA coverage by resource ID and preserves each object result independently of job status', async () => {
  const { read, calls } = appliance()
  const cached = []
  const result = await collectAzureInventory(read, { history: true, days: 7, readCompleted: (path, query) => {
    cached.push(path)
    return read(path, query)
  } })
  assert.deepEqual(result.warnings, [])
  assert.equal(result.policies.length, 2)
  assert.equal(result.policies[0].objectCount, 2)
  assert.deepEqual(result.policies[0].regions, ['UK West', 'West US 3'])
  assert.equal(result.policies[1].mode, 'SLA')
  assert.equal(result.policies[1].templateName, 'Gold template')
  assert.deepEqual(result.policies[1].sla, [{ kind: 'Backup', status: 'MetSla', percent: 100 }])
  assert.equal(result.sessions.length, 1)
  assert.equal(result.policies[1].status, 'warning')
  assert.ok(cached.includes('/api/v10/jobSessions'))
  assert.deepEqual(cached.filter(path => path.endsWith('/protectedItems')), ['/api/v10/jobSessions/run/protectedItems'])
  const [a, b] = result.objects
  assert.deepEqual(a.policyIds, [regular.id, sla.id])
  assert.deepEqual(b.policyIds, [regular.id])
  assert.equal(a.tasks[0].status, 'success')
  assert.equal(a.tasks[0].sizeBytes, 15)
  assert.equal(b.tasks.length, 0)
  assert.deepEqual(a.protection.sort(), ['Archive', 'Backup', 'Snapshot'])
  assert.equal(a.points.length, 2)
  assert.equal(a.points[0].policyId, sla.id)
  assert.equal(a.sizeBytes, 3 * 1024 ** 3)
  assert.equal(b.points.length, 0)
  assert.equal(result.license.used, 2)
  assert.equal(result.license.total, undefined)
  assert.equal('email' in result.license, false)
  assert.equal(result.overview.workers.running, 1)
  assert.equal(result.overview.storage.archiveBytes, 234)
  assert.equal(result.overview.workloads[0].protected, 2)
  assert.match(calls.find(c => c.endpoint === '/jobSessions').query.FromUtc, /T23:59:59Z$/)
  assert.ok(calls.some(c => c.endpoint === '/protectedItem/virtualMachines' && c.query.Offset === 1))
})

test('SLA protection uses enabled schedules and falls back to policy evidence when flags are absent', async () => {
  const on = { scheduleEnabled: true }
  const off = { scheduleEnabled: false, storeFor: 12 }
  async function coverage(slaConfiguration, policy = {}) {
    const { read } = appliance({
      '/policy/slaBased/virtualMachines': [{ ...sla, ...policy }],
      '/policyTemplates/slaTemplate': [{ id: 'plan', slaConfiguration }],
    })
    const { policies } = await collectAzureInventory(read)
    return policies.find(row => row.id === sla.id).protection
  }
  assert.deepEqual(await coverage({
    snapshot: { daily: on, weekly: off, monthly: off },
    backup: { daily: on, weekly: off, monthly: off, archive: off },
  }, { archiveStatus: 'NeverExecuted' }), ['Snapshot', 'Backup'])
  assert.deepEqual(await coverage({
    snapshot: { daily: off, weekly: off, monthly: off },
    backup: { daily: off, weekly: on, archive: on },
  }, { snapshotStatus: 'Success' }), ['Backup', 'Archive'])
  assert.deepEqual(await coverage({
    snapshot: { monthly: on }, backup: { daily: off, archive: off },
  }, { backupStatus: 'Success', archiveStatus: 'Success' }), ['Snapshot'])
  assert.deepEqual(await coverage(undefined), ['Backup'])
  assert.deepEqual(await coverage({ backup: { daily: {}, archive: {} } },
    { snapshotStatus: 'Success', archiveStatus: 'Success' }), ['Snapshot', 'Backup', 'Archive'])
})

test('Azure restore points use each resource family’s identifier and never infer object success from a policy or a corrupt point', async () => {
  const extra = {
    '/protectedItem/sql': [{ id: 'db', name: 'DB' }],
    '/protectedItem/cosmosDb': [{ id: 'account', name: 'Account' }],
    '/protectedItem/fileShares': [{ id: 'share', name: 'Share' }],
    '/protectedItem/postgresFlexible': [{ id: 'pg', name: 'PG' }],
    '/protectedItem/vnet': [{ id: 'network', subscriptionId: 'sub', subscriptionName: 'Subscription' }],
    '/restorePoints/sql': [{ id: 'db-point', pointInTime: now, databaseId: 'db', isCorrupted: true }],
    '/restorePoints/cosmosDb/continuous': [{ id: 'cosmos-point', pointInTime: now, accountId: 'account', type: 'Continuous' }],
    '/restorePoints/fileShares': [{ id: 'share-point', pointInTime: now, fileShareId: 'share', backupDestination: 'ManualSnapshot' }],
    '/restorePoints/postgresFlexible': [{ id: 'pg-point', pointInTime: now, serverId: 'pg', accessTier: 'Archive' }],
    '/restorePoints/vnets': [{ id: 'net-point', pointInTime: now, subscriptionId: 'sub', sizeInBytes: 42 }],
  }
  const { read, calls } = appliance(extra)
  const result = await collectAzureInventory(read)
  const items = Object.fromEntries(result.objects.map(item => [item.resourceId, item]))
  assert.deepEqual(items.db.protection, [])
  assert.equal(items.db.points[0].status, 'failed')
  assert.deepEqual(items.pg.protection, ['Archive'])
  assert.deepEqual(items.share.protection, ['Snapshot'])
  assert.deepEqual(items.account.protection, ['Continuous'])
  assert.equal(items.network.points[0].sizeBytes, 42)
  assert.ok(result.policies.some(policy => policy.id === 'factory' && !policy.enabled))
  assert.equal(calls.some(call => call.endpoint.endsWith('/run/protectedItems')), false)
  assert.equal(items.db.tasksComplete, false)
})

test('Azure session drawer returns native task and log results, scoped to one session', async () => {
  const { read, calls } = appliance({
    '/jobSessions/run/log': { jobSessionId: 'run', log: [{ status: 'Warning', logTime: now, message: 'Retrying', resourceHashId: vmA.id }] },
  })
  const detail = await collectAzureSession(read, 'run')
  assert.equal(detail.tasks[0].resourceId, vmA.id)
  assert.equal(detail.tasks[0].status, 'success')
  assert.equal(detail.log[0].status, 'warning')
  assert.equal(detail.log[0].resourceId, vmA.id)
  assert.equal(detail.log[0].message, 'Retrying')
  assert.deepEqual(detail.warnings, [])
  await assert.rejects(collectAzureSession(read, '../start'), /Invalid Azure session/)
  assert.equal(calls.length, 2)
  const mismatched = appliance({ '/jobSessions/run/log': { jobSessionId: 'other', log: [{ message: 'Another job' }] } })
  assert.equal((await collectAzureSession(mismatched.read, 'run')).log.length, 0)
})

test('a failed Azure detail request produces unknown evidence without leaking an upstream error or reassigning by name', async () => {
  const { read } = appliance({
    '/jobSessions/run/protectedItems': new Error('private detail'),
    '/restorePoints/virtualMachines': new Error('private detail'),
  })
  const result = await collectAzureInventory(read, { history: true })
  assert.ok(result.objects.every(item => !item.pointsComplete && !item.tasksComplete && !item.tasks.length))
  assert.equal(result.sessions[0].tasksComplete, false)
  assert.equal(result.warnings.length, 2)
  assert.doesNotMatch(result.warnings.join(' '), /private detail/)
  await assert.rejects(collectAzureInventory(async () => { throw new Error('private detail') }), /inventory is unavailable/)
})
