// Open Backup UI v1.5.0
const fs=require('node:fs'),ts=require('typescript')
require.extensions['.ts']=(m,name)=>m._compile(ts.transpileModule(fs.readFileSync(name,'utf8'),{compilerOptions:{
  module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true,
}}).outputText,name)
const {test}=require('node:test'),assert=require('node:assert/strict')
const {createDeploymentCache}=require('../lib/deployment-insights/cache.ts')
const {readHistoryPage,readSampleTasks,diskCount,sampleSessions}=require('../lib/deployment-insights/collect.ts')
const {TopologyRequestError}=require('../lib/topology/load.ts')
const id=n=>'aaaaaaaa-0000-4000-8000-'+String(n).padStart(12,'0')
const date='2026-12-05T07:00:00Z',end='2026-12-05T07:10:00Z',now=Date.parse(end)+3600000
const active=()=>new AbortController().signal
const page=(data,total=data.length)=>({data,pagination:{skip:0,total,count:data.length}})
const selection=(key,host='vc')=>({type:'VirtualMachine',platform:'VSphere',hostName:host,name:'Server '+key,objectId:'vm-'+key})
function fixtures(intent={}) {
  const calls=[]
  let denied=false
  async function read(path) {
    calls.push(path)
    if (denied) throw new TopologyRequestError('Unauthorized',401)
    const url=new URL(path,'http://test')
    switch(url.pathname) {
    case '/api/v1/serverTime':return {serverTime:date,ianaTimeZoneId:'Europe/London'}
    case '/api/v1/jobs': return page([1,2].map(n=>({id:id(n),name:'Job '+n,type:'VSphereBackup',
      schedule:{runAutomatically:true,daily:{isEnabled:true,dailyKind:'Everyday',localTime:'07:00'}},
      virtualMachines:{includes:[selection(1),selection(2),...(n===2?[{type:'Folder',name:'Prod'}]:[])],excludes:{vms:[selection(2)]}},
      storage:{backupProxies:{autoSelectEnabled:false,proxyIds:[id(9)]}},
    })))
    case '/api/v1/jobs/states':return page([{id:id(1),name:'Job 1',nextRun:'2026-12-06T07:00:00Z'}])
    case '/api/v1/backupInfrastructure/proxies':return page([{id:id(9),name:'Proxy A',type:'ViProxy',server:{maxTaskCount:4,transportMode:'Auto'}}])
    case '/api/v1/backupInfrastructure/proxies/states':return page([{id:id(9),type:'ViProxy',isOnline:true,isDisabled:false}])
    case '/api/v1/sessions': return page([{id:id(10),jobId:id(1),name:'Run 1',sessionType:'BackupJob',creationTime:date,endTime:end,progress:{processingRate:'25 MB/s',bottleneck:'Proxy'}},
      {id:id(11),jobId:id(2),sessionType:'Restore',creationTime:date},
      {id:id(12),jobId:id(2),sessionType:'BackupJob',creationTime:'2026-10-01T07:00:00Z'}])
    case '/api/v1/sessions/'+id(10)+'/taskSessions':return page([{id:id(20),sessionId:id(10),name:'VM1',creationTime:date,endTime:end}],12)
    case '/api/v1/taskSessions/'+id(20)+'/logs':
      if(intent.logFailure) throw new TopologyRequestError('permission denied',403)
      return {totalRecords:3,records:[{title:'Busy: Source 3% > Proxy 85% > Network 1% > Target 3%'},{title:'Using backup proxy Proxy A for disk Hard disk 1 [hotadd]'},{title:'Unrelated application message'}]}
    default:throw new Error('Unexpected request')
    }
  }
  return {calls,read,deny:()=>{denied=true}}
}
test('deployment directory verifies job selection, proxy settings and scoped seven-day sessions before bounded workload reads',async()=>{
  const data=fixtures(),cache=createDeploymentCache(()=>now,()=>3600000)
  const disks=[]
  const readDisks=async vm=>{disks.push(vm);return {platform:'VSphere',disks:[{id:2000},{id:2001}]}}
  const initial=await cache('account-a','VBR',data.read,active(),{},readDisks)
  assert.equal(initial.scheduleTimeZone,'Europe/London')
  assert.deepEqual(initial.jobs.map(j=>j.selectionComplete),[true,false])
  assert.deepEqual(initial.jobs.map(j=>j.explicitVMs.length),[1,1])
  assert.deepEqual(initial.jobs[0].proxyIds,[id(9)])
  assert.equal(initial.proxies[0].maxTasks,4)
  assert.equal(initial.proxies[0].configuredTransport,'Auto')
  assert.equal(initial.sessions.length,1)
  assert.equal(initial.taskLogs.length,0)
  assert.equal(initial.coverage.hasMore,true)
  const n=data.calls.length
  await cache('account-a','VBR',data.read,active())
  assert.equal(data.calls.length,n)
  const full=await cache('account-a','VBR',data.read,active(),{enrich:true},readDisks)
  assert.equal(disks.length,1)
  assert.deepEqual(full.jobs.map(j=>j.explicitVMs[0].diskCount),[2,2])
  assert.equal(full.taskLogs.length,1)
  assert.equal(full.taskLogs[0].records.length,2)
  assert.equal(full.coverage.eligibleTasks,12)
  assert.equal(full.coverage.limited,true)
  assert.equal(full.coverage.hasMore,false)
  const other=await cache('account-b','VBR',data.read,active())
  assert.equal(other.taskLogs.length,0)
})
test('partial or unauthorized log evidence cannot be converted into a healthy or complete estimate',async()=>{
  const data=fixtures({logFailure:true}),cache=createDeploymentCache(()=>now,()=>60000)
  await cache('a','VBR',data.read,active())
  const result=await cache('a','VBR',data.read,active(),{enrich:true})
  assert.equal(result.coverage.failedReads,1)
  assert.equal(result.coverage.inspectedTasks,0)
  data.deny()
  await assert.rejects(cache('a','VBR',data.read,active(),{refresh:true}),/Unauthorized/)
  await assert.rejects(cache('a','VBR',data.read,active()),/Unauthorized/)
})
test('bounded VMware proxy sampling includes repeated runs on the same day and preserves the ordinary workload sample',async()=>{
  const runs=Array.from({length:20},(_,i)=>({id:id(100+i),startedAt:new Date(now-i*60000).toISOString(),endedAt:new Date(now+60000-i*60000).toISOString(),jobId:id(1),bottleneck:'Proxy'}))
  const file={...runs[0],id:id(500),jobId:id(2)}, jobs=[{id:id(1),type:'VSphereBackup'},{id:id(2),type:'FileBackup'}]
  const result=sampleSessions([...runs,file],jobs)
  assert.equal(result.priority.size,12);assert.equal(result.selected.length,13)
  assert.deepEqual(result.selected.slice(0,12).map(run=>run.id),runs.slice(0,12).map(run=>run.id))
  assert.equal(result.selected[12].id,file.id);assert.equal(result.priority.has(file.id),false)
  for (const [target,limit] of [[true,12],[false,3]]) {
    const page=await readSampleTasks(async url=>{
      assert.equal(new URL(url,'https://example.invalid').searchParams.get('limit'),String(limit))
      return {data:Array.from({length:limit},(_,i)=>({id:id(600+i),sessionId:runs[0].id})),pagination:{total:20}}
    },runs[0],target)
    assert.equal(page.tasks.length,limit);assert.equal(page.limited,true)
  }
})
test('per-VM disk enrichment starts at rev2 while VMware jobs, task logs and warm reads stay available on earlier sources',async()=>{
  for(const [revision,expected] of [['1.3-rev0',0],['1.3-rev1',0],['1.3-rev2',1],['1.3-rev3',1]]){
    const source=fixtures(),cache=createDeploymentCache(()=>now,()=>3600000)
    let requested=0,negotiations=0
    const disks=async()=>{requested++;return {platform:'VSphere',disks:[{id:2000}]}}
    const getRevision=async()=>{negotiations++;return revision}
    await cache('source','VBR',source.read,active(),{getRevision},disks)
    const full=await cache('source','VBR',source.read,active(),{enrich:true,getRevision},disks)
    await cache('source','VBR',source.read,active(),{getRevision},disks)
    assert.equal(negotiations,1);assert.equal(requested,expected);assert.equal(full.jobs.length,2);assert.equal(full.taskLogs.length,1)
    assert.deepEqual(full.jobs.map(j=>j.explicitVMs[0].diskCount),expected ? [1,1] : [undefined,undefined])
    assert.equal(full.coverage.hasMore,false);assert.equal(full.coverage.failedReads,0)
  }
})
test('finished task evidence survives reopening and an expired overview requests a background refresh',async()=>{
  let clock=now
  const data=fixtures(),cache=createDeploymentCache(()=>clock,()=>60000)
  await cache('a','VBR',data.read,active())
  await cache('a','VBR',data.read,active(),{enrich:true})
  const calls=data.calls.length
  clock+=61000
  const previous=await cache('a','VBR',data.read,active())
  assert.equal(previous.asOf,new Date(now).toISOString())
  assert.equal(previous.coverage.hasMore,true)
  assert.equal(data.calls.length,calls)
  const fresh=await cache('a','VBR',data.read,active(),{enrich:true})
  assert.equal(fresh.asOf,new Date(clock).toISOString())
  const logsRead=()=>data.calls.filter(path=>path.endsWith('/logs')).length
  const before=logsRead()
  await cache('a','VBR',data.read,active(),{enrich:true})
  assert.equal(logsRead(),before)
  await cache('a','VBR',data.read,active(),{refresh:true})
  await cache('a','VBR',data.read,active(),{enrich:true})
  assert.equal(logsRead(),before+1)
})
test('validated navigation reuses the same model only in the same source and principal snapshot',async()=>{
  const {deploymentView}=require('../lib/deployment-insights/presentation.ts')
  const data=fixtures(),cache=createDeploymentCache(()=>now,()=>60000)
  const evidence=await cache('principal-a','VBR',data.read,active())
  const first=deploymentView(evidence,'source',null)
  assert.ok(first.model)
  const unchanged=deploymentView(await cache('principal-a','VBR',data.read,active()),'source',first.version)
  assert.equal(unchanged.model,undefined)
  assert.equal(unchanged.pending,true)
  assert.strictEqual(deploymentView(evidence,'source',null).model,first.model)
  const other=await cache('principal-b','VBR',data.read,active())
  assert.ok(deploymentView(other,'source',first.version).model)
  const more=await cache('principal-a','VBR',data.read,active(),{enrich:true})
  const full=deploymentView(more,'source',first.version)
  assert.ok(full.model)
  assert.equal(full.pending,false)
  assert.notEqual(full.version,first.version)
  assert.equal(first.model.coverage.hasMore,true)
  assert.equal(full.model.coverage.hasMore,false)
  const refreshed=await cache('principal-a','VBR',data.read,active(),{refresh:true})
  assert.ok(deploymentView(refreshed,'source',full.version).model)
})
test('history rejects overlapping pages and disk totals require authoritative machine details',async()=>{
  const repeat=()=>({data:[{id:id(1)},{id:id(1)}],pagination:{skip:0,count:2,total:2}})
  await assert.rejects(readHistoryPage(repeat,date,end,0),/Inconsistent/)
  assert.throws(()=>diskCount({platform:'VSphere'}))
  assert.throws(()=>diskCount({platform:'VSphere',disks:[{id:1},{id:1}]}))
  assert.equal(diskCount({platform:'VSphere',disks:[]}),0)
})
test('frequent jobs cannot monopolize a seven-day workload sample',()=>{
  const all=Array.from({length:50},(_,n)=>({id:id(100+n),startedAt:date,endedAt:end,jobId:id(n===49?2:1)}))
  const sample=sampleSessions(all,[{id:id(1),platform:'VMware'},{id:id(2),platform:'VMware'}])
  assert.equal(sample.eligible,50)
  assert.deepEqual(sample.selected.map(x=>x.jobId),[id(1),id(2)])
})
test('one bounded sample includes native file, Entra and agent tasks alongside VMs and skips jobs with unknown processing roles',()=>{
  const types=['VSphereBackup','FileBackup','FileBackupCopy','WindowsAgentBackup','EntraIDTenantBackup','EntraIDAuditLogBackup','EntraIDTenantBackupCopy','BackupCopy','Unknown']
  const jobs=types.map((type,i)=>({id:id(i),type,platform:null}))
  const runs=jobs.flatMap((job,j)=>Array.from({length:7},(_,day)=>({
    id:id(100+j*7+day),jobId:job.id,startedAt:new Date(now-day*86400000-3600000).toISOString(),endedAt:new Date(now-day*86400000).toISOString(),
  })))
  const sample=sampleSessions(runs,jobs)
  assert.equal(sample.eligible,56);assert.equal(sample.selected.length,36)
  assert.deepEqual(new Set(sample.selected.slice(0,8).map(r=>r.jobId)),new Set(jobs.slice(0,8).map(j=>j.id)))
  assert.ok(sample.selected.every(run=>run.jobId!==id(8)))
})
