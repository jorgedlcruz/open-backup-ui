// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)
const { collectJobDetail } = require('../lib/vbazure/job.ts')
const { collectJobRun, workloadLog, runBytes } = require('../lib/vbazure/job-session.ts')

const id = '00000000-0000-0000-0000-000000000001'
const sessionId = '00000000-0000-0000-0000-000000000002'
const other = '00000000-0000-0000-0000-000000000003'
const inventory = {
  policies:[{id, mode:'Classic', type:'Virtual machine', path:'/policies/virtualMachines'}],
  objects:[
    {name:'vm',resourceId:'1',policyIds:[id,other],pointsComplete:true,
      points:[{policyId:id,status:'retained',at:'2026-05-20'},{policyId:id,status:'failed'},
        {policyId:other,status:'retained'},{status:'retained'}]},
    {name:'vm',resourceId:'2',policyIds:[other]},
  ],
  sessions:[{id:sessionId,policyId:id},{id:'other',policyId:other}],warnings:[],
}
const page = (...results) => ({results,totalCount:results.length})
test('Azure job detail scopes runs and points by policy and keeps sensitive configuration fields out',async()=>{
  const read = async path=>{
    if(path.endsWith('/repositories')) return page({id:'repo',name:'Central',enableEncryption:false,credential:'sensitive'})
    return {id,backupType:'SelectedItems',retrySettings:{retryCount:0},serviceAccountId:'sensitive',
      dailySchedule:{backupSchedule:{hours:[0,12],retention:{timeRetentionDuration:7,retentionDurationType:'Days'},
        targetRepositoryId:'repo'},snapshotSchedule:{hours:[1],snapshotsToKeep:1}}}
  }
  const detail = await collectJobDetail(read,inventory,id)
  assert.equal(detail.objects.length,1)
  assert.equal(detail.objects[0].retained,1)
  assert.equal(detail.objects[0].complete,false)
  assert.deepEqual(detail.sessions.map(s=>s.id),[sessionId])
  assert.deepEqual(detail.schedules.map(s=>s.retention),['1 snapshot','7 days'])
  assert.equal(detail.schedules[1].timing,'00:00, 12:00')
  assert.equal(detail.destinations[0].encryption,false)
  assert.equal(detail.schedules[1].destination,'Central')
  assert.equal(detail.properties[0][1],'0')
  assert.doesNotMatch(JSON.stringify(detail),/sensitive/)
  assert.equal(await collectJobDetail(read,inventory,other),null)
})

test('Azure SLA job settings include template thresholds and repository overrides, omit disabled archive',async()=>{
  const job = {...inventory.policies[0],mode:'SLA',templateId:other,storageTemplateId:sessionId,path:'/policy/slaBased/virtualMachines'}
  const data = await collectJobDetail(async path=>{
    if(path.endsWith('/repositories'))return page()
    if(path.endsWith(other))return {id:other,slaConfiguration:{threshold:{metTargetAbove:97},backup:{
      daily:{scheduleEnabled:true,createEvery:2,createUnit:'Hour',storeFor:14,storeForUnit:'Day'},archive:{scheduleEnabled:false}}}}
    if(path.endsWith(sessionId))return {id:sessionId,name:'Storage',storageConfiguration:{backupRepository:{
      defaultRepositoryName:'East',items:[{repositoryName:'West',regionName:'UK West',repositoryImmutabilityEnabled:true}]}}}
    return {id}
  },{...inventory,policies:[job]},id)
  assert.equal(data.templateThreshold,97)
  assert.equal(data.schedules.length,1)
  assert.equal(data.schedules[0].timing,'Every 2 hours')
  assert.deepEqual(data.destinations.map(d=>d.name),['East','West'])
  assert.equal(data.destinations[1].immutable,true)
})

const session = {id:sessionId,backupJobInfo:{policyId:id,protectedInstancesCount:2},status:'Warning'}
const task = {jobSessionId:sessionId,startTime:'2026-05-20T12:20:00Z',status:'Success',rates:{transferredDataBytes:0}}
test('Per-workload Azure results use attempts and precise log IDs even when both names match',async()=>{
  const run = await collectJobRun(async path=>{
    if(path.endsWith('/protectedItems'))return page(
      {resource:{id:'one',name:'vm'},runs:[{...task,startTime:'2026-05-20T12:15:00Z',status:'Error'},task]},
      {resource:{id:'two',name:'vm'},runs:[{...task,status:'Error',rates:{transferredDataBytes:100}}]})
    if(path.endsWith('/log'))return {jobSessionId:sessionId,log:[
      {message:'session only'}, {resourceHashId:'one',message:'one'}, {resourceHashId:'two',message:'two'}]}
    return session
  },id,sessionId)
  assert.equal(run.status,'warning')
  assert.deepEqual(run.workloads.map(w=>w.status),['success','failed'])
  assert.equal(run.workloads[0].attempts.length,2)
  assert.equal(runBytes(run,'transferred'),100)
  assert.equal(runBytes(run,'read'),undefined)
  assert.deepEqual(workloadLog(run.log,run.workloads[0]).map(e=>e.message),['one'])
})

test('A different parent, foreign sessions and partial evidence never produce false Azure workload success',async()=>{
  let calls=0
  const read=async()=>{calls++;return session}
  assert.equal(await collectJobRun(read,id,'../invalid'),null)
  assert.equal(await collectJobRun(read,other,sessionId),null)
  assert.equal(calls,1)
  const data=await collectJobRun(async path=>{
    if(path.endsWith('/log'))return {jobSessionId:other,log:[{message:'not related'}]}
    if(path.endsWith('/protectedItems'))return page({resource:{name:'vm',id:'one'},runs:[{...task,jobSessionId:other}]})
    return session
  },id,sessionId)
  assert.equal(data.complete,false)
  assert.equal(data.workloads[0].status,'other')
  assert.equal(data.log.length,0)
  assert.equal(data.warnings.length,2)
  assert.equal(runBytes(data,'transferred'),undefined)
})
