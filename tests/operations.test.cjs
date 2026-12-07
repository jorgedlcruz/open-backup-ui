// Open Backup UI v1.4.0
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename)
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { z } = require('zod')
const { filterJobs, filterRepositories, capacityRepositories, needsAttention, latestJobResults, utilization, repositoryRisk, capacitySummary, sessionSummary, activityBuckets, exportJobsCsv } = require('../lib/operations/model.ts')
const { readOperationsCollection, loadOperations } = require('../lib/operations/load.ts')
const { TopologyRequestError } = require('../lib/topology/load.ts')
const { UnsupportedVbrRevision } = require('../lib/vbr/revision.ts')
const now = new Date('2026-10-16T12:00:00Z')
const collection = data => ({ data, available: true, complete: true })
const session = (id, result, extra = {}) => ({ id, jobId: 'j1', name: 'Backup', sessionType: 'BackupJob', state: 'Stopped', creationTime: '2026-10-16T01:00:00Z', result: { result }, ...extra })
const snapshot = sessions => ({ range: '24h', from: '2026-10-15T12:00:00Z', fetchedAt: now.toISOString(), sessions: collection(sessions) })

test('current job results drive triage, active retries do not become unresolved failures', () => {
  assert.equal(needsAttention({ lastResult: 'Failed', status: 'Running' }), false)
  assert.equal(needsAttention({ lastResult: 'Success', status: 'Stopped' }), false)
  assert.equal(needsAttention({ lastResult: 'Failed', status: 'Disabled' }), true)
  assert.equal(needsAttention({ status: 'Stopped' }), false)
})
test('latest job results count VBR job states, including running or disabled jobs, and reconcile with the successful jobs filter', () => {
  const jobs = [
    { id: 'last', name: 'Daily', lastResult: 'Success', status: 'Stopped' },
    { id: 'prior', name: 'Weekly', lastResult: 'Success', status: 'Disabled', lastRun: '2026-09-10T00:00:00Z' },
    { id: 'running', name: 'Daily copy', lastResult: 'Success', status: 'Running' },
    { id: 'warn', name: 'Warning', lastResult: 'Warning' },
    { id: 'fail', name: 'Failed', lastResult: 'Failed' },
    { id: 'none', name: 'Never run', lastResult: 'None' },
    { id: 'missing', name: 'Missing' },
  ]
  assert.deepEqual(latestJobResults(jobs), { success: 3, warning: 1, failed: 1, known: 5, unknown: 2, percent: 60 })
  assert.deepEqual(filterJobs(jobs, 'success', '').map(j => j.id).sort(), ['last', 'prior', 'running'])
  assert.deepEqual(filterJobs(jobs, 'success', ' COPY ').map(j => j.id), ['running'])
  // The session's own warning can differ from the native last result on its job state.
  assert.equal(sessionSummary(snapshot([session('run', 'Warning', { jobId: 'last' })])).percent, 0)
})
test('unreported job outcomes remain unknown and a known failure can produce a genuine zero', () => {
  assert.equal(latestJobResults([]).percent, null)
  assert.deepEqual(latestJobResults([{ lastResult: 'None' }, { lastResult: null }]),
    { success: 0, warning: 0, failed: 0, known: 0, unknown: 2, percent: null })
  assert.equal(latestJobResults([{ lastResult: 'Failed' }]).percent, 0)
})
test('failed jobs rank before warnings and search includes repositories', () => {
  const jobs = [{ id: 'a', name: 'Warning', lastResult: 'Warning' }, { id: 'b', name: 'Failed', lastResult: 'Failed', repositoryName: 'Offsite' }, { id: 'c', name: 'Active', status: 'Running' }]
  assert.deepEqual(filterJobs(jobs, 'attention', '').map(j => j.id), ['b', 'a'])
  assert.deepEqual(filterJobs(jobs, 'all', '  OFFSITE ').map(j => j.id), ['b'])
  assert.deepEqual(filterJobs(jobs, 'running', '').map(j => j.id), ['c'])
})
test('success denominator excludes maintenance, restores, active and unknown results', () => {
  const data = snapshot([session('a', 'Success'), session('b', 'Warning'), session('c', 'Failed'), session('d', 'Success', { sessionType: 'RestoreVm' }), session('e', 'Success', { sessionType: 'RepositoryMaintenance' }), session('f', 'None'), session('g', 'Success', { state: 'Working' }), session('h', 'Success', { creationTime: '2026-10-14T00:00:00Z' })])
  const summary = sessionSummary(data)
  assert.equal(summary.completed, 3)
  assert.ok(Math.abs(summary.percent - 100 / 3) < 0.000001)
  assert.equal(activityBuckets(data).reduce((n, b) => n + b.Success + b.Warning + b.Failed, 0), 3)
  assert.equal(sessionSummary(snapshot([])).percent, null)
})
test('invalid and unlimited capacity remains unknown; offline has priority', () => {
  for (const repo of [{}, { capacityGB: 0, freeGB: 0 }, { capacityGB: -1, freeGB: -1 }, { capacityGB: 100, freeGB: 101 }]) assert.equal(utilization(repo), null)
  assert.equal(repositoryRisk({ capacityGB: 100, freeGB: 5, isOnline: true }), 'Critical')
  assert.equal(repositoryRisk({ capacityGB: 100, freeGB: 20, isOnline: true }), 'Low space')
  assert.equal(repositoryRisk({ capacityGB: 100, freeGB: 95, isOnline: false }), 'Offline')
  assert.equal(repositoryRisk({ capacityGB: 100, freeGB: 95 }), 'Unknown')
})
test('SOBR parents and unknown capacity do not inflate reported repository totals', () => {
  const result = capacitySummary([{ id: 'parent', capacityGB: 100, freeGB: 20 }, { id: 'extent', capacityGB: 100, freeGB: 20, scaleOutRepositoryDetails: { scaleOutRepositoryId: 'parent' } }, { id: 'unknown', capacityGB: -1, freeGB: -1 }])
  assert.equal(result.total, 100)
  assert.equal(result.percent, 80)
  assert.equal(result.measured, 1)
})

test('capacity metric drilldowns use the same measured set as reported capacity totals', () => {
  const repos = [
    {id:'parent',name:'Parent',capacityGB:500,freeGB:100},
    {id:'typed-parent',name:'Aggregate',type:'ScaleOut',capacityGB:500,freeGB:100},
    {id:'extent',name:'Extent',capacityGB:500,freeGB:100,scaleOutRepositoryDetails:{scaleOutRepositoryId:'parent'}},
    {id:'full',name:'Full',capacityGB:100,freeGB:0},
    {id:'unknown',name:'Unmeasured',capacityGB:-1,freeGB:-1},
  ]
  const measured = filterRepositories(repos,'measured','')
  assert.deepEqual(measured.map(r=>r.id),['extent','full'])
  assert.deepEqual(capacityRepositories(repos).map(r=>r.id),['extent','full','unknown'])
  assert.equal(capacitySummary(repos).measured,measured.length)
  assert.equal(capacitySummary(repos).total,600)
  assert.equal(capacitySummary(repos).free,100)
  assert.deepEqual(filterRepositories(repos,'unmeasured','').map(r=>r.id),['unknown'])
  assert.deepEqual(filterRepositories(repos,'all','').map(r=>r.id),repos.map(r=>r.id))
})

test('unmeasured drilldown distinguishes missing capacity from genuinely zero free space and combines with search', () => {
  const repos = [
    {id:'full',name:'Full',capacityGB:100,freeGB:0},
    {id:'missing',name:'Cloud Missing'},
    {id:'unlimited',name:'Cloud Unlimited',capacityGB:-1,freeGB:-1},
    {id:'invalid',name:'Invalid',capacityGB:100,freeGB:110},
    {id:'zero',name:'Zero capacity',capacityGB:0,freeGB:0},
  ]
  assert.deepEqual(filterRepositories(repos,'unmeasured','').map(r=>r.id),['missing','unlimited','invalid','zero'])
  assert.deepEqual(filterRepositories(repos,'unmeasured',' CLOUD ').map(r=>r.id),['missing','unlimited'])
  assert.equal(capacitySummary([repos[0]]).free,0)
  assert.equal(capacitySummary([repos[0]]).measured,1)
  assert.equal(capacitySummary(repos.slice(1)).measured,0)
})

test('capacity issue filters retain offline and critical overlap, boundaries, and updates without flagging unknown as healthy', () => {
  const repos = [
    {id:'both',name:'Offline full',capacityGB:100,freeGB:1,isOnline:false},
    {id:'critical',name:'Critical',capacityGB:100,freeGB:10,isOnline:true},
    {id:'low',name:'Low',capacityGB:100,freeGB:20,isOnline:true},
    {id:'update',name:'Update',capacityGB:100,freeGB:80,isOnline:true,isOutOfDate:true},
    {id:'healthy',name:'Healthy',capacityGB:100,freeGB:80,isOnline:true},
    {id:'unknown',name:'Unknown'},
  ]
  assert.deepEqual(filterRepositories(repos,'attention','').map(r=>r.id),['both','critical','low','update'])
  assert.deepEqual(filterRepositories(repos,'critical','').map(r=>r.id),['both','critical'])
  assert.deepEqual(filterRepositories(repos,'offline','').map(r=>r.id),['both'])
  assert.deepEqual(filterRepositories(repos,'attention','offline').map(r=>r.id),['both'])
})

test('job metric categories exclude active retries from failures while disabled results remain independently visible', () => {
  const jobs = [
    {id:'retry',name:'Retry',status:'Running',lastResult:'Failed'},
    {id:'starting',name:'Starting',status:'Starting',lastResult:'Warning'},
    {id:'failed',name:'Failed',status:'Stopped',lastResult:'Failed'},
    {id:'disabled',name:'Disabled',status:'Disabled',lastResult:'Failed'},
    {id:'warning',name:'Warning',status:'Stopped',lastResult:'Warning'},
  ]
  assert.deepEqual(filterJobs(jobs,'failed','').map(j=>j.id),['disabled','failed'])
  assert.deepEqual(filterJobs(jobs,'warning','').map(j=>j.id),['warning'])
  assert.deepEqual(filterJobs(jobs,'running','').map(j=>j.id),['retry','starting'])
  assert.deepEqual(filterJobs(jobs,'disabled','').map(j=>j.id),['disabled'])
})
test('CSV escapes formulas, embedded quotes and commas', () => {
  const csv = exportJobsCsv([{ name: '=HYPERLINK("bad")', repositoryName: 'one,two', type: '@evil' }])
  assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'))
  assert.ok(csv.includes('"one,two"'))
  assert.ok(csv.includes('"\'@evil"'))
})
test('pagination preserves history filters and follows server totals', async () => {
  const paths = []
  const result = await readOperationsCollection(async path => {
    paths.push(path)
    const url = new URL(path, 'https://test.invalid')
    return { data: [{ id: url.searchParams.get('skip') }], pagination: { total: 3 } }
  }, '/sessions?createdAfterFilter=yesterday', z.object({ id: z.string() }))
  assert.equal(result.data.length, 3)
  assert.equal(result.complete, true)
  assert.ok(paths.every(path => path.includes('createdAfterFilter=yesterday')))
})
for (const maximum of ['1.3-rev3', '1.3-rev2', '1.3-rev1', '1.3-rev0']) {
  test('operations read the richest session contract and reuse it on following pages on ' + maximum, async () => {
    const calls = []
    const richer = maximum >= '1.3-rev2'
    const data = await loadOperations(async (path, revision) => {
      const url = new URL(path, 'https://test.invalid')
      if (url.pathname === '/api/v1/serverInfo') throw new TopologyRequestError('Server info denied', 403)
      if (url.pathname !== '/api/v1/sessions') {
        assert.equal(revision, undefined)
        return url.pathname.endsWith('bestPractices') ? { items: [] } : { data: [] }
      }
      const skip = Number(url.searchParams.get('skip'))
      calls.push([skip, revision])
      if (revision > maximum) throw new UnsupportedVbrRevision()
      // Older session contracts return valid pages with some backup families omitted.
      const total = richer ? 3 : 1
      const type = ['BackupJob', 'EndpointBackup', 'PlatformBackupJob'][skip]
      return { data: [session(String(skip), skip === 0 ? 'Warning' : 'Success', { sessionType: type })], pagination: { skip, count: 1, total } }
    }, 'VBR', '24h', now)
    const negotiated = ['1.3-rev3', '1.3-rev2', '1.3-rev1', '1.3-rev0']
    const expected = negotiated.slice(0, negotiated.indexOf(maximum) + 1).map(revision => [0, revision])
    if (richer) expected.push([1, maximum], [2, maximum])
    assert.deepEqual(calls, expected)
    assert.equal(data.sessions.complete, true)
    assert.equal(sessionSummary(data).completed, richer ? 3 : 1)
    assert.equal(sessionSummary(data).success, richer ? 2 : 0)
  })
}
test('a permission denial or ordinary validation error on session reads never retries using another revision', async () => {
  for (const status of [400, 403, 502]) {
    const revisions = []
    const data = await loadOperations(async (path, revision) => {
      if (path.startsWith('/api/v1/sessions?')) {
        revisions.push(revision)
        throw new TopologyRequestError('Cannot read this collection', status)
      }
      return path.endsWith('bestPractices') ? { items: [] } : { data: [] }
    }, 'VBR', '24h', now)
    assert.deepEqual(revisions, ['1.3-rev3'])
    assert.equal(data.sessions.available, false)
  }
})
test('an interrupted later history page retains validated counts while an authorization failure discards them', async () => {
  const withFailure = (error, failOffset = 1) => loadOperations(async path => {
    if (!path.startsWith('/api/v1/sessions?')) return path.endsWith('bestPractices') ? { items: [] } : { data: [] }
    const skip = Number(new URL(path, 'https://test.invalid').searchParams.get('skip'))
    if (skip === failOffset) throw error
    return { data: [session('run', 'Success')], pagination: { skip, count: 1, total: 2 } }
  }, 'VBR', '30d', now)
  for (const error of [new DOMException('Timed out', 'TimeoutError'), new TopologyRequestError('Upstream unavailable', 502)]) {
    const data = await withFailure(error)
    assert.deepEqual(data.sessions.data.map(s => s.id), ['run'])
    assert.equal(data.sessions.available, true)
    assert.equal(data.sessions.complete, false)
    assert.equal(sessionSummary(data).success, 1)
    assert.ok(data.warnings.some(w => w.startsWith('Session history: partial collection.')))
  }
  for (const snapshot of [
    await withFailure(new DOMException('Timed out', 'TimeoutError'), 0),
    await withFailure(new TopologyRequestError('Access denied', 403)),
  ]) assert.deepEqual(snapshot.sessions, { data: [], available: false, complete: false })
  await assert.rejects(withFailure(new TopologyRequestError('Reconnect', 401)), { status: 401 })
})
test('repeated pages and view limits never claim complete coverage', async () => {
  const schema = z.object({ id: z.string() })
  const read = async () => ({ data: [{ id: 'a' }], pagination: { total: 20 } })
  assert.equal((await readOperationsCollection(read, '/jobs', schema)).complete, false)
  assert.equal((await readOperationsCollection(read, '/jobs', schema, 1)).complete, false)
})
test('one unavailable optional collection preserves successful sections', async () => {
  const result = await loadOperations(async path => {
    if (path.includes('repositories')) throw new Error('Unsupported')
    if (path.includes('bestPractices')) return { items: [] }
    return { data: [], pagination: { total: 0 } }
  }, 'VBR', '24h', now)
  assert.equal(result.jobs.available, true)
  assert.equal(result.repositories.available, false)
  assert.equal(result.sessions.available, true)
  assert.equal(result.warnings.length, 1)
})
test('authentication failure is propagated instead of reporting empty healthy sections', async () => {
  await assert.rejects(() => loadOperations(async () => { throw new TopologyRequestError('Reconnect', 401) }, 'VBR', '24h', now), { status: 401 })
})
test('a completely unavailable source is an error, never a connected empty snapshot', async () => {
  await assert.rejects(() => loadOperations(async () => { throw new Error('offline') }, 'VBR', '24h', now), { status: 502 })
})
