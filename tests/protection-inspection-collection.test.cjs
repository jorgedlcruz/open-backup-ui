// Open Backup UI v1.5.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), ts = require('typescript')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file)
const { collectInspection } = require('../lib/protection-inspection/collect.ts')
const { inspectionDayComplete, selectInspection } = require('../lib/protection-inspection/model.ts')
const { readInspection, createTaskInspectionCache } = require('../lib/protection-inspection/cache.ts')
const { parseInspectionQuery } = require('../lib/protection-inspection/query.ts')
const { TopologyRequestError } = require('../lib/topology/load.ts')

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const now = new Date('2026-03-01T02:00:00Z'), at = '2026-03-01T00:58:00Z'
const run = { id: id(2), jobId: id(1), name: 'Nightly', state: 'Stopped', result: { result: 'Success' }, sessionType: 'BackupJob', creationTime: at }
const obj = { id: id(3), backupId: id(4), platformName: 'VMware', type: 'VirtualMachine', name: 'vm-one' }
const point = { id: id(5), backupId: id(4), sessionId: id(2), creationTime: at, originalSize: 1234, type: 'Increment' }
const task = { id: id(6), sessionId: id(2), name: 'vm-one', state: 'Stopped', type: 'Backup', sessionType: 'BackupJob',
  result: { result: 'Failed' }, creationTime: at, progress: { processedSize: 0 } }
const options = scope => ({ scope, source: 'test', revision: '1.3-rev3', signal: new AbortController().signal, now })
function source(patch = {}) {
  const paths = {
    '/api/v1/jobs/states': [{id:id(1), name:'Nightly', type:'VSphereBackup'}],
    '/api/v1/sessions': [run], '/api/v1/taskSessions': [task],
    '/api/v1/backups': [{id:id(4), name:'copy', jobId:id(1)}], '/api/v1/backupObjects': [obj],
    ['/api/v1/backupObjects/' + obj.id + '/restorePoints']: [point], ...patch,
  }
  const calls = []
  const read = async path => {
    calls.push(path)
    const url = new URL(path,'https://example.invalid')
    if (url.pathname === '/api/v1/serverInfo') return { buildVersion:'13.1.0.411' }
    const rows = paths[url.pathname]
    if (rows instanceof Error) throw rows
    assert.ok(Array.isArray(rows), 'Unexpected path ' + url.pathname)
    const skip = Number(url.searchParams.get('skip') ?? 0), limit = Number(url.searchParams.get('limit') ?? 200)
    const data = rows.slice(skip, skip + limit)
    return {data, pagination:{ skip, count:data.length, total:rows.length }}
  }
  return {read, calls}
}
test('retained points across copies use UTC dates, native sizes and exact session and point links', async () => {
  const {read, calls} = source({
    '/api/v1/backupObjects': [obj, {...obj, backupId:id(20)}],
    ['/api/v1/backupObjects/' + obj.id + '/restorePoints']: [
      point, {...point, id:id(7), creationTime:'2026-02-22T19:00:00-05:00'},
      {...point, id:id(8), creationTime:'2026-02-22T23:59:59Z'}, {...point, id:id(9), creationTime:'2026-03-01T02:00:01Z'},
    ],
  })
  const snapshot = await collectInspection(read,'points',7,options('point-boundaries'))
  assert.equal(snapshot.inventoryComplete, true)
  assert.equal(snapshot.rows.length, 1)
  const [row] = snapshot.rows
  assert.equal(row.complete, true)
  assert.deepEqual(row.events.map(e => e.id), [point.id, id(7)])
  assert.equal(row.events[1].at, '2026-02-23T00:00:00.000Z')
  assert.equal(row.events[0].sizeBytes, 1234)
  assert.equal(row.events[0].sizeKind, 'original')
  assert.equal(row.events[0].href,'/vbr/jobs/' + id(1) + '?session=' + id(2))
  const url = new URL(row.events[0].pointHref,'https://example.invalid')
  assert.equal(url.searchParams.get('objectId'), obj.id)
  assert.equal(url.searchParams.get('pointId'), point.id)
  assert.ok(calls.every(path => !path.includes('/taskSessions')))
  const queried = calls.find(path => path.includes('/restorePoints?'))
  const bounds = new URL(queried, 'https://example.invalid').searchParams
  assert.equal(bounds.get('createdAfterFilter'),'2026-02-22T23:59:59.999Z')
  assert.equal(bounds.get('createdBeforeFilter'),'2026-03-01T02:00:00.001Z')
})
test('an all-time Protected Data window can supply inspection; a date window cannot supply all-time history',async()=>{
  const {readObjectRestorePointWindow}=require('../lib/restore-points/cached-collection.ts')
  const older={...point,id:id(29),creationTime:'2025-12-01T00:00:00Z'}
  const range={start:Date.parse('2026-02-23T00:00:00Z'),end:now.getTime()}
  const calls=[]
  let forbidden=false
  const read=async path=>{
    calls.push(path)
    if(forbidden) throw new TopologyRequestError('forbidden',403)
    const bounded=new URL(path,'https://example.invalid').searchParams.has('createdAfterFilter')
    const data=bounded ? [point]:[point,older]
    return { data, pagination:{skip:0,total:data.length} }
  }
  for(const [scope,firstRange] of [['range-first',true],['full-first',false]]){
    const initial=calls.length
    await readObjectRestorePointWindow(read,scope,obj.id,firstRange ? {range}:{})
    const full=await readObjectRestorePointWindow(read,scope,obj.id)
    assert.equal(full.pointCount,2)
    const bounded=await readObjectRestorePointWindow(read,scope,obj.id,{range})
    assert.deepEqual(bounded.data.map(item=>item.id),[point.id])
    assert.equal(calls.length-initial,firstRange?2:1)
    forbidden=true
    await assert.rejects(readObjectRestorePointWindow(read,scope,obj.id,{range,refresh:true}),{status:403})
    await assert.rejects(readObjectRestorePointWindow(read,scope,obj.id),{status:403})
    forbidden=false
  }
})
test('actual task result and processed zero survive a successful parent run', async () => {
  const { read } = source()
  const { rows, warnings } = await collectInspection(read,'tasks',7,options('task-link'))
  assert.deepEqual(warnings, [])
  const [event] = rows[0].events
  assert.equal(event.status,'failed')
  assert.equal(event.href, '/vbr/sessions/' + id(2) + '?task=' + id(6))
  assert.equal(event.jobSessionId,id(2))
  assert.equal(event.taskId,id(6))
  assert.equal(event.sizeBytes,0)
  assert.equal(event.sizeKind,'processed')
})
function managedAgentSource(scopedError) {
  const parent = { ...run, id: id(30), sessionType: 'AgentBackup', name: 'Physical servers', result: { result: 'Warning' }, endTime: '2026-03-01T01:05:00Z' }
  const prior = { ...parent, id: id(31), creationTime: '2026-02-26T23:59:00Z', endTime: '2026-02-27T00:05:00Z' }
  const computers = ['ad-01.example.test', 'ad-02.example.test'].map((name, i) => ({
    ...obj, id: id(32+i), name, platformName: 'WindowsPhysical', type: 'Directory',
  }))
  const children = [parent, prior].flatMap((p, i) => computers.map((c,j) => ({
    ...p, id: id(40+i*2+j), name: p.name + ' - ' + c.name, jobId: id(70+j), sessionType: 'AgentManagement',
  })))
  const machineTasks = children.map((run,i) => ({
    ...task, sessionType: 'AgentManagement', id: id(50+i), sessionId: run.id, creationTime: run.creationTime,
    name: computers[i%2].name.toUpperCase(), result: { result: i < 2 ? 'Success' : 'Failed' },
    restorePointId: i < 2 ? id(60+i) : null,
  }))
  const detail = p => '/api/v1/sessions/' + p.id + '/taskSessions'
  const other = { ...obj, id: id(35), name: computers[0].name, backupId: id(36) }
  const fixture = source({
    '/api/v1/jobs/states': [{ id: id(1), name: parent.name, type: 'WindowsAgentBackup' }],
    '/api/v1/sessions': [parent, prior, ...children],
    '/api/v1/backupObjects': [...computers, other],
    '/api/v1/backups': [{ id: id(4), jobId: id(1), jobType: 'WindowsAgentBackup' }, { id: id(36), jobId: id(37), jobType: 'VSphereBackup' }],
    ...Object.fromEntries(computers.map((c,i) => ['/api/v1/backupObjects/' + c.id + '/restorePoints', [
      { ...point, id: id(60+i), sessionId: children[i].id },
    ]])),
    ['/api/v1/backupObjects/' + other.id + '/restorePoints']: [],
    // The parent-scoped listing contains one additional task and also repeats globally visible IDs.
    '/api/v1/taskSessions': [...machineTasks.slice(0,3),
      { ...machineTasks[0], id: id(84), sessionType: 'MalwareDetection' },
      { ...machineTasks[0], id: id(85), type: 'AgentDiscovery' }],
    [detail(parent)]: scopedError || [...machineTasks.slice(0,2), { ...machineTasks[0], id:id(90), sessionType:'BackupJob' }],
    [detail(prior)]: scopedError || machineTasks.slice(2),
  })
  return { ...fixture, parent, prior, other, computers, children, machineTasks }
}
test('managed-agent tasks attach to the canonical job and child detail, including failed tasks without restore points', async () => {
  const {read,calls,parent,prior,other,computers,machineTasks} = managedAgentSource()
  const snapshot = await collectInspection(read,'tasks',7,options('agent-parent-membership'))
  assert.deepEqual(snapshot.warnings, [])
  assert.equal(snapshot.rows.find(r => r.id === other.id).events.length,0)
  const page = selectInspection(snapshot,{job: id(1)},0,25)
  assert.equal(page.total,2)
  for (const [index,computer] of computers.entries()) {
    const row = page.rows.find(r => r.id === computer.id)
    assert.equal(row.type, 'Windows agent computer')
    assert.deepEqual(row.jobs,[{id: id(1),name: parent.name}])
    assert.deepEqual(row.events.map(e => e.id), [machineTasks[index].id,machineTasks[2+index].id])
    assert.deepEqual(row.events.map(e => e.status), ['success','failed'])
    assert.deepEqual(row.events.map(e => e.jobSessionId),[parent.id,prior.id])
    for (const e of row.events) {
      assert.equal(e.jobId,parent.jobId)
      assert.equal(e.jobName,parent.name)
      assert.equal(e.href,'/vbr/sessions/' + e.sessionId + '?task=' + e.taskId)
    }
  }
  assert.equal(calls.filter(p => /\/sessions\/[^/]+\/taskSessions/.test(p)).length,2)
})
test('agent scope denial preserves only independently verified computer tasks and never links a child as a public job run', async () => {
  const {read,computers,machineTasks,parent,prior,other} = managedAgentSource(new TopologyRequestError('forbidden',403))
  const snapshot = await collectInspection(read,'tasks',7,options('agent-parent-denied'))
  assert.ok(snapshot.warnings.some(w => w.includes('cannot read agent backup')))
  assert.equal(snapshot.rows.find(r => r.id === other.id).complete,true)
  for (const [index,computer] of computers.entries()) {
    const row = snapshot.rows.find(r => r.id === computer.id)
    assert.deepEqual(row.events.map(e => e.id), [machineTasks[index].id])
    assert.equal(row.events[0].jobId,parent.jobId)
    assert.equal(row.events[0].jobSessionId,undefined)
    assert.equal(inspectionDayComplete(row, prior.creationTime.slice(0,10)),false)
    assert.equal(inspectionDayComplete(row, prior.endTime.slice(0,10)),false)
    assert.equal(inspectionDayComplete(row, '2026-02-28'),true)
  }
})
test('managed-agent restore points retain the public backup job and exact child run without a per-run lookup',async () => {
  const {read,calls,computers,children,parent} = managedAgentSource()
  const snapshot = await collectInspection(read,'points',7,options('agent-retained'))
  for (const [index,c] of computers.entries()) {
    const row = snapshot.rows.find(r => r.id === c.id)
    assert.deepEqual(row.jobs,[{id: parent.jobId,name: parent.name}])
    assert.equal(row.events[0].sessionId,children[index].id)
    assert.equal(row.events[0].href,'/vbr/sessions/' + children[index].id)
  }
  assert.ok(calls.every(path => !path.includes('/taskSessions')))
})
function azurePolicySource({ denyParent = false, denyGlobal = false, empty = false } = {}) {
  const parent = { ...run, name: 'Azure nightly', sessionType: 'PlatformBackupJob', platformName: 'AzureCompute',
    endTime: '2026-03-01T01:00:00Z' }
  const peer = { ...parent, id: id(110), sessionType: 'PlatformSnapshotJob' }
  const vm = { ...obj, platformName: 'AzureCompute', name: 'WEB-EAST' }
  const vmwareClone = { ...vm, id: id(111), platformName: 'VMware' }
  const otherPolicyClone = { ...vm, id: id(112), backupId: id(113) }
  const noTask = { ...vm, id: id(114), name: 'DB-EAST' }
  const objects = [vm, vmwareClone, otherPolicyClone, noTask]
  const member = { ...task, id: id(115), sessionId: id(116), sessionType: 'EndpointBackup',
    platformType: 'AzureCompute', name: 'web-east' }
  const list = run => '/api/v1/sessions/' + run.id + '/taskSessions'
  const denied = new TopologyRequestError('forbidden', 403)
  const fixture = source({
    '/api/v1/jobs/states': [{ id: parent.jobId, name: parent.name }],
    '/api/v1/sessions': [peer, parent],
    '/api/v1/backupObjects': objects,
    '/api/v1/backups': [{ id: vm.backupId, jobId: parent.jobId }, { id: otherPolicyClone.backupId, jobId: id(117) }],
    ...Object.fromEntries(objects.map(o => ['/api/v1/backupObjects/' + o.id + '/restorePoints', []])),
    '/api/v1/taskSessions': denyGlobal ? denied : [member],
    [list(parent)]: denyParent ? denied : empty ? [] : [member],
    [list(peer)]: [],
  })
  return { ...fixture, parent, peer, member, vm, vmwareClone, otherPolicyClone, noTask, list }
}
test('Azure tasks match one VM in its policy and retain both the backing session and exact public run', async () => {
  const {read, calls, parent, peer, member, vm, vmwareClone, otherPolicyClone, noTask, list} = azurePolicySource()
  const snapshot = await collectInspection(read, 'tasks', 7, options('azure-exact-task-parent'))
  const [matched] = snapshot.rows.filter(row => row.id === vm.id)
  assert.deepEqual(matched.events.map(e => ({
    id: e.id, taskId: e.taskId, sessionId: e.sessionId, jobSessionId: e.jobSessionId,
    jobId: e.jobId, status: e.status, href: e.href, kind: e.kind, sizeBytes: e.sizeBytes,
  })), [{
    id: member.id, taskId: member.id, sessionId: member.sessionId, jobSessionId: parent.id,
    jobId: parent.jobId, status: 'failed', href: '/vbr/sessions/' + parent.id + '?task=' + member.id,
    kind: parent.sessionType, sizeBytes: member.progress.processedSize,
  }])
  for (const o of [vmwareClone, otherPolicyClone, noTask]) {
    assert.deepEqual(snapshot.rows.find(row => row.id === o.id).events, [])
  }
  for (const run of [peer, parent]) assert.ok(calls.some(path => path.split('?')[0] === list(run)))
})
test('successful Azure policy runs with empty membership cannot claim a same-clock task', async () => {
  const {read, calls, peer, parent, list} = azurePolicySource({empty:true})
  const snapshot = await collectInspection(read, 'tasks', 7, options('azure-empty-run-members'))
  assert.ok(snapshot.rows.length > 0)
  assert.ok(snapshot.rows.every(row => row.events.length === 0))
  for (const run of [peer, parent]) assert.ok(calls.some(path => path.split('?')[0] === list(run)))
})
test('denied Azure membership keeps an unresolved task unknown on its candidate day only', async () => {
  const {read, parent, vm, vmwareClone, noTask} = azurePolicySource({denyParent:true})
  const snapshot = await collectInspection(read, 'tasks', 7, options('azure-restricted-policy-run'))
  const day = parent.creationTime.slice(0,10)
  const row = snapshot.rows.find(row => row.id === vm.id)
  assert.deepEqual(row.events, [])
  assert.equal(inspectionDayComplete(row, day), false)
  assert.equal(inspectionDayComplete(row, '2026-02-28'), true)
  assert.equal(inspectionDayComplete(snapshot.rows.find(row => row.id === noTask.id), day), true)
  assert.equal(inspectionDayComplete(snapshot.rows.find(row => row.id === vmwareClone.id), day), true)
})
test('global task denial leaves Azure workload coverage unknown and avoids scanning policy sessions', async () => {
  const {read, calls, parent, vm} = azurePolicySource({denyGlobal:true})
  const snapshot = await collectInspection(read, 'tasks', 7, options('azure-denied-global-history'))
  const row = snapshot.rows.find(row => row.id === vm.id)
  assert.deepEqual(row.events, [])
  assert.equal(inspectionDayComplete(row, parent.creationTime.slice(0,10)), false)
  assert.ok(calls.every(path => !/\/sessions\/[^/]+\/taskSessions/.test(path)))
  assert.ok(snapshot.warnings.some(w => w.includes('cannot read object session history')))
})
test('Azure membership resumes after successive deadlines without rereading verified policy runs', async () => {
  const { readAzureSessionMembership } = require('../lib/protection-inspection/azure-session-membership.ts')
  const { parent, member, list } = azurePolicySource()
  const pairs = Array.from({ length: 20 }, (_, index) => {
    const start = now.getTime() - (index + 1) * 60_000
    const times = { creationTime: new Date(start).toISOString(), endTime: new Date(start + 5000).toISOString() }
    return {
      run: { ...parent, ...times, id: id(1000 + index) },
      task: { ...member, ...times, id: id(2000 + index), sessionId: id(3000 + index) },
    }
  })
  const fixture = source(Object.fromEntries(pairs.map(({ run, task }) => [list(run), [task]])))
  const runs = pairs.map(pair => pair.run), tasks = pairs.map(pair => pair.task)
  const context = { ...options('azure-resume-after-deadline'), days: 30 }
  const verifiedPaths = new Set()
  async function pass(readBudget, refresh = false) {
    const deadline = new AbortController()
    const attempts = []
    const result = await readAzureSessionMembership(async (path, _revision, signal) => {
      attempts.push(path.split('?')[0])
      if (attempts.length > readBudget) deadline.abort(new DOMException('Inspection deadline', 'TimeoutError'))
      signal.throwIfAborted()
      return fixture.read(path)
    }, runs, tasks, { ...context, refresh, signal: deadline.signal })
    // Already confirmed parents must be replayed from the preceding pass.
    assert.ok(attempts.every(path => !verifiedPaths.has(path)))
    for (const run of result.parents.values()) verifiedPaths.add(list(run))
    return result
  }
  const first = await pass(5)
  assert.equal(first.pending, true)
  assert.ok(first.parents.size > 0 && first.parents.size < pairs.length)
  const second = await pass(5, true)
  assert.equal(second.pending, true)
  assert.ok(second.parents.size > first.parents.size)
  for (const [taskId, owner] of first.parents) assert.equal(second.parents.get(taskId)?.id, owner.id)
  const last = await pass(Infinity)
  assert.equal(last.pending, false)
  for (const { run, task } of pairs) assert.equal(last.parents.get(task.id)?.id, run.id)
  assert.deepEqual(await pass(0), last)
})
test('historical job names reach every workload, filter and run even if job states has only an ID', async () => {
  const oldJob = '1000000a-0000-4000-8000-000000000001'
  const second = { ...obj, id: id(8), name: 'vm-two' }
  const { read } = source({
    '/api/v1/jobs/states': [{ id: oldJob, name: oldJob }],
    '/api/v1/backupObjects': [obj, second],
    '/api/v1/backups': [{ id: obj.backupId, jobId: oldJob, name: 'An archive copy' }],
    '/api/v1/sessions': [
      { ...run, id:id(28), jobId:oldJob, name:'Infrastructure Item Saving', sessionType:'Infrastructure' },
      { ...run, jobId:oldJob.toUpperCase(), name:'Historical nightly job' },
    ],
    ['/api/v1/backupObjects/' + second.id + '/restorePoints']: [],
  })
  for (const mode of ['points', 'tasks', 'jobs']) {
    const snapshot = await collectInspection(read, mode, 7, options('names-' + mode))
    const page = selectInspection(snapshot, {job:oldJob})
    assert.deepEqual(page.facets.jobs, [{id:oldJob, name:'Historical nightly job'}])
    assert.equal(page.total, mode === 'jobs' ? 1 : 2)
    assert.ok(page.rows.every(row => row.jobs[0].name === 'Historical nightly job'))
    assert.equal(page.rows[0].events[0].jobName, 'Historical nightly job')
  }
})
test('missing names retain distinct selectable IDs without inventing a job name from a workload or backup', async () => {
  const { read } = source({
    '/api/v1/jobs/states': [], '/api/v1/sessions': [],
    '/api/v1/taskSessions': [{ ...task, backupObjectId:obj.id, jobId:id(1), jobName:id(1) }],
    '/api/v1/backupObjects': [obj, { ...obj, backupId:id(22), jobId:id(21) }],
  })
  const snapshot = await collectInspection(read, 'tasks', 7, options('unreported-job-names'))
  const page = selectInspection(snapshot, { job:id(1) })
  assert.deepEqual(page.facets.jobs, [{id:id(1), name:'Unknown job'}, {id:id(21), name:'Unknown job'}])
  assert.equal(page.rows[0].events[0].jobId, id(1))
  assert.equal(page.rows[0].events[0].jobName, undefined)
  assert.deepEqual(selectInspection(snapshot, { job:id(21) }).rows[0].events, [])
})
test('cloud facets join schedule and SLA policy names by VBR job ID; display names and policy unique IDs are separate', async () => {
  const vpc = { ...obj, jobId:id(1), platformName:'AWS', type:'ExternalPlatformValue5', jobName:'123456789012' }
  const other = { ...vpc, id:id(43), jobId:id(41), backupId:id(42), name:'another object' }
  const { read } = source({
    '/api/v1/jobs/states': [], '/api/v1/backupObjects':[vpc, other],
    '/api/v1/backups': [{id:obj.backupId, jobId:id(1), name:'123456789012'}, {id:id(42), jobId:id(41), name:'retained copy'}],
    '/api/v1/sessions': [], '/api/v1/taskSessions': [],
    ['/api/v1/backupObjects/' + other.id + '/restorePoints']: [],
  })
  const calls = []
  const inventoryContext = { serverCredentials:true, explorerPrincipalKey:'inspector', getExplorer:() => ({
    send: async (path, { body }) => {
      calls.push(path)
      const sla = path.endsWith('/slaBased')
      const policy = { id:sla ? id(41) : id(1), uniqueId: sla ? id(1) : id(41),
        name:sla ? 'Nightly SLA' : 'VPC configuration', policyType:'Aws_VPC', appliance:{type:'Aws'}, isEnabled:true }
      return { data:[policy], pagination:{ skip:body.skip, total:1 } }
    },
  }) }
  const input = { ...options('cloud-policy-names'), inventoryContext }
  for (const mode of ['tasks','points']) {
    const snapshot = await collectInspection(read, mode, 7, input)
    assert.deepEqual(selectInspection(snapshot, {}).facets.jobs,
      [{id:id(41),name:'Nightly SLA'}, {id:id(1),name:'VPC configuration'}])
  }
  assert.equal(calls.length, 2)
  assert.ok(calls.some(path => path.endsWith('/scheduleBased')) && calls.some(path => path.endsWith('/slaBased')))
  for (const override of [{revision:'1.3-rev2'}, {inventoryContext:{ ...inventoryContext, serverCredentials:false }}]) {
    const snapshot = await collectInspection(read, 'tasks', 7, { ...input, ...override })
    assert.ok(selectInspection(snapshot, {}).facets.jobs.every(job => job.name === 'Unknown job'))
  }
  assert.equal(calls.length, 2)
  const restricted = { ...inventoryContext, explorerPrincipalKey:'restricted', getExplorer:() => {
    throw new Error('Policy catalog forbidden')
  } }
  const snapshot = await collectInspection(read, 'tasks', 7, { ...input, inventoryContext:restricted })
  assert.ok(selectInspection(snapshot, {}).facets.jobs.every(job => job.name === 'Unknown job'))
})
test('ambiguous names stay unknown; explicit restore-point membership resolves a renamed object', async () => {
  const second = {...obj,id:id(10)}
  const {read} = source({
    '/api/v1/backupObjects':[obj,second],
    ['/api/v1/backupObjects/' + second.id + '/restorePoints']: [],
    '/api/v1/taskSessions':[task, {...task,id:id(27),restorePointId:point.id,name:'Name before rename'}],
  })
  const { rows, inventoryComplete } = await collectInspection(read,'tasks',30,options('ambiguous-owners'))
  assert.equal(inventoryComplete, false)
  assert.deepEqual(rows.map(r => r.events.map(e => e.taskId)), [[id(27)],[]])
  assert.ok(rows.every(row => !row.complete))
})
test('expired points do not hide real tasks when job and name identify one native VM', async () => {
  const member = { ...obj, name:'web', objectId:'vm-123' }
  const oldSnapshot = { ...member, id:id(15), objectId:'165', backupId:id(40) }
  const otherJobMember = { ...member, id:id(16), objectId:'vm-998', backupId:id(41) }
  const inventoryOnly = { ...oldSnapshot, id:id(17), name:'inventory-only' }
  const missingParent = { ...member, id:id(18), name:'missing-parent', backupId:id(45) }
  const objects = [member, oldSnapshot, otherJobMember, inventoryOnly, missingParent]
  const { read } = source({
    '/api/v1/backupObjects':objects, '/api/v1/backups':[
      {id:obj.backupId,jobId:id(1)}, {id:id(40),jobType:'StorageSnapshot'}, {id:id(41),jobId:id(42)},
    ],
    '/api/v1/taskSessions':[{...task,name:'web'}, {...task,id:id(77),name:'a deleted VM'},
      {...task,id:id(78),backupObjectId:id(99),name:'not in inventory',creationTime:'2026-02-28T05:00:00Z'}],
    ...Object.fromEntries(objects.map(o=>['/api/v1/backupObjects/'+o.id+'/restorePoints',[]])),
  })
  const snapshot = await collectInspection(read,'tasks',30,options('duplicate-scoped-job'))
  const [matched,storage,other,unrelated,orphaned] = snapshot.rows
  assert.deepEqual(matched.events.map(e=>[e.id,e.status,e.sessionId]), [[task.id,'failed',run.id]])
  assert.equal(matched.objectRef,'vm-123')
  assert.equal(storage.objectRef,'165')
  assert.deepEqual([storage,other,unrelated].map(row=>[row.events.length,row.complete]), [[0,true],[0,true],[0,true]])
  assert.equal(unrelated.objectRef,undefined)
  assert.deepEqual(orphaned.incompleteDates,['2026-03-01'])
  assert.equal(inspectionDayComplete(matched,'2026-02-28'),true)
  assert.equal(inspectionDayComplete(matched,'2026-03-01'),false)
})
test('two same-name members of one job keep a native task unassigned and scope uncertainty to its UTC date', async () => {
  const sibling = { ...obj, id:id(10), objectId:'vm-456' }
  const { read } = source({
    '/api/v1/backupObjects':[{...obj,objectId:'207'},sibling],
    ['/api/v1/backupObjects/' + obj.id + '/restorePoints']:[],
    ['/api/v1/backupObjects/' + sibling.id + '/restorePoints']:[],
    '/api/v1/taskSessions':[{ ...task, result:{result:'Success'} }],
  })
  const snapshot = await collectInspection(read,'tasks',30,options('ambiguous-task-detail'))
  assert.deepEqual(snapshot.rows.map(r=>r.events),[[],[]])
  assert.deepEqual(snapshot.rows.map(r=>r.incompleteDates),[['2026-03-01'],['2026-03-01']])
  assert.deepEqual(snapshot.rows.map(r=>r.objectRef),['207','vm-456'])
  const [unassigned] = snapshot.unassignedTasks
  assert.equal(snapshot.unassignedTasks.length,1)
  assert.deepEqual(unassigned.candidateIds,[obj.id,sibling.id].sort())
  assert.equal(unassigned.event.status,'success')
  assert.equal(unassigned.event.href,'/vbr/sessions/'+run.id+'?task='+task.id)
  assert.equal(unassigned.event.jobId,run.jobId)
})
test('job history includes jobs without runs and excluded infrastructure sessions never appear',async()=>{
  const {read,calls} = source({
    '/api/v1/jobs/states':[ {id:id(1),name:'Nightly'}, {id:id(20),name:'New job'} ],
    '/api/v1/sessions':[run,{...run,id:id(98),sessionType:'Infrastructure'}],
  })
  const {rows} = await collectInspection(read,'jobs',30,options('job-runs'))
  assert.deepEqual(rows.map(row => row.events.map(event => event.id)), [[run.id],[]])
  assert.ok(rows.every(row => row.complete))
  assert.ok(calls.every(path => !path.includes('backupObjects') && !path.includes('taskSessions')))
})
test('permission-limited object point read cannot become a confirmed empty row', async () => {
  const {read} = source({ ['/api/v1/backupObjects/' + obj.id + '/restorePoints']:new TopologyRequestError('blocked',403) })
  const {rows,warnings} = await collectInspection(read,'points',7,options('restricted'))
  assert.deepEqual(rows[0].events,[])
  assert.equal(rows[0].complete,false)
  assert.ok(warnings.some(note => note.includes('cannot read')))
})
test('cache reuses snapshots across filters, isolates principals and reads one object on cold exact-row queries',async()=>{
  const second = {...obj,id:id(10)}
  const {read,calls} = source({
    '/api/v1/backupObjects':[obj,second], ['/api/v1/backupObjects/' + second.id + '/restorePoints']:[],
  })
  const context = options('cache-a')
  await readInspection(read,'points',7,{...context,rowId:obj.id})
  assert.ok(!calls.some(path => path.includes(second.id)))
  const snapshot=await readInspection(read,'points',7,context), n=calls.length
  assert.equal(snapshot.rows.length,2)
  await readInspection(read,'points',7,{...context,rowId:second.id})
  assert.equal(calls.length,n)
  await readInspection(read,'points',7,options('cache-b'))
  assert.ok(calls.length>n)
})
test('job run history is shared with object inspection for the same principal and window',async()=>{
  const {read,calls} = source(), input = options('shared-history')
  const jobs = await readInspection(read,'jobs',30,input)
  const { rows, evidenceFrom } = await readInspection(read,'tasks',30,{...input,now:new Date(now.getTime()+60_000)})
  assert.equal(calls.filter(path => path.startsWith('/api/v1/sessions?')).length,1)
  assert.equal(rows[0].events[0].status,'failed')
  assert.equal(evidenceFrom,jobs.asOf)
  await readInspection(read,'jobs',30,{...input,refresh:true})
  assert.equal(calls.filter(path => path.startsWith('/api/v1/sessions?')).length,2)
})
test('a usable snapshot with pending Azure membership retries in 15 seconds and resumes normal caching once resolved', async () => {
  let clock = now.getTime(), reads = 0
  const get = createTaskInspectionCache(() => clock, () => 3_600_000, async () => ({
    asOf: new Date(clock).toISOString(), inventoryComplete: false, rows: [{ complete: true, events: [] }],
    azureMembershipPending: ++reads === 1,
  }))
  const fetch = () => get(source().read, 30, { ...options('azure-snapshot-retry'), now: new Date(clock) })
  assert.equal((await fetch()).azureMembershipPending, true)
  clock += 14_999
  assert.equal((await fetch()).azureMembershipPending, true)
  assert.equal(reads, 1)
  clock++
  assert.equal((await fetch()).azureMembershipPending, false)
  clock += 30_000
  assert.equal((await fetch()).azureMembershipPending, false)
  assert.equal(reads, 2)
})
test('scheduled warming publishes atomically, shares foreground refresh and continues partial work immediately', async () => {
  let clock = now.getTime(), calls = 0, finish
  const get = createTaskInspectionCache(() => clock, () => 60_000, async (_read, _mode, _days, input) => {
    calls++
    assert.equal(input.refresh, false)
    const partial = await new Promise(resolve => { finish = resolve })
    return { asOf: new Date(clock).toISOString(), rows: [{id:obj.id, complete:true, events:[]}], azureMembershipPending:partial }
  })
  const fetch = (input = {}) => get(source().read, 30, {
    ...options('azure-scheduled-publication'), now: new Date(clock), refresh:false, ...input,
  })
  const first = fetch({background:true})
  finish(false)
  const published = await first
  clock += 60_005
  assert.equal(await fetch(), published) // before the next scheduler tick
  assert.equal(calls, 1)
  const warming = fetch({background:true})
  const manual = fetch({refresh:true})
  assert.equal(await fetch(), published)
  assert.equal(calls, 2)
  finish(true)
  const partial = await warming
  assert.equal(partial.azureMembershipPending, true)
  assert.equal(await manual, partial)
  assert.equal(await fetch(), published)
  const continuation = fetch({background:true})
  assert.equal(calls, 3)
  assert.equal(await fetch(), published)
  finish(false)
  const next = await continuation
  assert.notEqual(next, published)
  assert.equal(await fetch(), next)
  assert.equal(calls, 3)
})
test('authorization loss inside a soft-failing section immediately removes the earlier publication', async () => {
  let deny = false, finish, sawDenial
  const detected = new Promise(resolve => { sawDenial = resolve })
  const get = createTaskInspectionCache(() => now.getTime(), () => 60_000, async read => {
    try { await read('/api/v1/taskSessions') }
    catch {
      sawDenial()
      await new Promise(resolve => { finish = resolve })
      return { asOf: now.toISOString(), rows: [], inventoryComplete:false }
    }
    return { asOf: now.toISOString(), rows: [{ id:obj.id, complete:true, events:[] }] }
  })
  const fetch = (input = {}) => get(async () => { if (deny) throw new TopologyRequestError('Forbidden', 403) }, 7,
    { ...options('azure-permissions-changed'), ...input })
  assert.equal((await fetch({background:true})).rows.length, 1)
  deny = true
  const warming = fetch({background:true})
  await detected
  const reader = fetch()
  finish()
  assert.equal((await reader).rows.length, 0)
  assert.equal((await warming).rows.length, 0)
})
test('invalidating a warm principal discards an in-flight publication and requires fresh access before rebuilding', async () => {
  const principal = 'warm-principal-revoked'
  let finish, builds = 0, deny = false, probes = 0
  const get = createTaskInspectionCache(() => now.getTime(), () => 60_000, async (_read, _mode, _days, input) => {
    builds++
    if (builds === 1) await new Promise(resolve => { finish = resolve })
    else assert.equal(input.refresh, true)
    return { asOf: now.toISOString(), rows: [{ id: obj.id, events: [], complete: true }] }
  })
  const read = async path => {
    assert.equal(path, '/api/v1/taskSessions?limit=1')
    probes++
    if (deny) throw new TopologyRequestError('Forbidden', 403)
  }
  const pending = get(read, 30, options(principal))
  get.invalidateScope(principal)
  finish()
  await assert.rejects(pending, { status: 403 })
  deny = true
  await assert.rejects(get(read, 30, options(principal)), { status: 403 })
  assert.equal(builds, 1)
  deny = false
  assert.equal((await get(read, 30, options(principal))).rows.length, 1)
  assert.equal(probes, 2)
})

test('scheduled publication is isolated by principal, revision, UTC date and window and has a bounded stale interval', async () => {
  let clock = now.getTime(), reads = 0
  const get = createTaskInspectionCache(() => clock, () => 60_000, async (_read, _mode, _days, input) => {
    reads++
    return { asOf: input.now.toISOString(), rows: [{id:obj.id, complete:true, events:[]}] }
  })
  const fetch = (scope, days, extra = {}) => get(source().read, days, { ...options(scope), now:new Date(clock), ...extra })
  await fetch('scheduled-A',7,{background:true})
  await fetch('interactive-B',7)
  await fetch('scheduled-A',30)
  await fetch('scheduled-A',7,{revision:'1.3-rev1'})
  assert.equal(reads,4)
  clock += 2 * 60_000
  await fetch('scheduled-A',7)
  assert.equal(reads,5)
  clock += 86_400_000
  await fetch('scheduled-A',7)
  assert.equal(reads,6)
})
test('inspection requests accept only 7 or 30 days and bounded exact-day detail',()=>{
  const parse = text => parseInspectionQuery(new URLSearchParams(text))
  assert.equal(parse('').days,7)
  for (const days of [7,30]) assert.equal(parse('days='+days).days,days)
  assert.deepEqual(parse('job=a&job=b&job=a&type=VM&type=Agent').filters, {job:['a','b'], type:['VM','Agent']})
  assert.deepEqual(parse('job=a&type=File%2CShare').filters, {job:'a', type:'File,Share'})
  assert.equal(parse('job=a&job=%00'), undefined)
  assert.equal(parse('search=a&search=b'), undefined)
  assert.equal(parse('format=evidence&rowId=abc&evidenceDay=2024-02-29&eventLimit=50').eventLimit,50)
  for (const input of ['days=90','days=8','days=7&days=30','limit=51','mode=sessions','rowId=a%00b','offset=-1','format=evidence','evidenceDay=2025-02-29','eventLimit=3'])
    assert.equal(parse(input),undefined,input)
})
