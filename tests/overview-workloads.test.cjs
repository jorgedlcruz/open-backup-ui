// Open Backup UI v1.5.0
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true},
}).outputText, filename)
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { firstDue, assess, enrichProtectedRows } = require('../lib/overview/workloads.ts')
const { loadVbrWorkloads, protectedVbrWorkloads, vbrSchedule } = require('../lib/overview/vbr-workloads.ts')
const { createVbrWorkloadCache, createVbmWorkloadCache } = require('../lib/overview/workload-cache.ts')
const { loadVbmWorkloads, vbmSchedule } = require('../lib/overview/vbm-workloads.ts')
const id = n => 'be9741aa-89eb-4694-8aba-' + String(n).padStart(12, '0')
const now = new Date('2026-11-28T15:15:00Z')
const daily = {mode:'daily', days:[0,1,2,3,4,5,6], wallTime:'23:00', anchor:'2026-11-28T23:00:00Z'}
const date = text => Date.parse(text)

test('VB365 summary and detail retain stable unknowns for the customer TTL and retry an actual failed read together',async()=>{
  let clock=0,scans=0,error
  const ttl=60000, signal=new AbortController().signal
  const cached=createVbmWorkloadCache(()=>clock,()=>ttl)
  const read=async()=>{if(error)throw error}
  const scan=async checked=>{
    scans++
    try { await checked('/v8/JobSessions') } catch { /* Partial evidence can still name a workload. */ }
    return {asOf:new Date(clock).toISOString(),rows:[{id:'workload',status:'unknown'}],complete:false,warnings:['Schedule unknown']}
  }
  const get=(force=false)=>cached('my scope',read,scan,signal,force)
  const initial=await get()
  clock=30000
  assert.equal((await get()).detail.asOf,initial.detail.asOf)
  assert.equal(initial.retryAt,undefined)
  assert.equal(scans,1)
  error=Object.assign(new Error('dashboard unavailable'),{status:502})
  const retry=await get(true)
  assert.equal(retry.retryAt,45000)
  clock=44999
  assert.equal((await get()).detail.asOf,retry.detail.asOf)
  assert.equal(scans,2)
  error=undefined;clock=45000
  assert.equal((await get()).retryAt,undefined)
  assert.equal(scans,3)
})

test('VBR details keep stable coverage limitations for the settings interval, while real failures retry early',async()=>{
  let clock=0,ttl=60000,calls=0, failure
  const cached=createVbrWorkloadCache(()=>clock,()=>ttl)
  const signal=new AbortController().signal
  const raw=async()=>{if(failure)throw failure}
  const detail={asOf:now.toISOString(),rows:[{name:'EC2 instance'}],complete:false,warnings:['Unknown schedule.']}
  const load=async read=>{calls++;await read('/inventory');return detail}
  const get=(force=false)=>cached('a',raw,load,signal,force)
  assert.deepEqual(await get(),detail)
  clock=16000
  assert.deepEqual(await get(),detail);assert.equal(calls,1)
  ttl=20000;clock=21000
  failure=Object.assign(new Error('upstream unavailable'),{status:502})
  const stale=await get()
  assert.equal(stale.stale,true);assert.equal(stale.asOf,detail.asOf);assert.match(stale.warnings.at(-1),/observation from/)
  assert.equal(calls,2)
  assert.equal((await get()).stale,true);assert.equal(calls,2)
  await assert.rejects(cached('another account',raw,load,signal),/upstream unavailable/)
  failure=undefined;clock+=16000
  assert.equal((await get()).stale,undefined)
  const before=calls
  await get(true);assert.equal(calls,before+1)
  failure=Object.assign(new Error('denied'),{status:403})
  await assert.rejects(get(true),/denied/)
  failure=Object.assign(new Error('still unavailable'),{status:503})
  await assert.rejects(get(),/still unavailable/)
})

test('partial surviving rows retry after a failed optional read, and a swallowed denial retires old details',async()=>{
  let clock=0,problem
  const cached=createVbrWorkloadCache(()=>clock,()=>60000)
  const signal=new AbortController().signal
  const raw=async()=>{if(problem)throw Object.assign(new Error('read failed'),{status:problem})}
  const get=(force=false)=>cached('a',raw,async checked=>{
    let allowed=true
    try {await checked('/jobs')} catch {allowed=false}
    return {rows:allowed?[{id:'permitted detail'}]:[],asOf:new Date(clock).toISOString(),complete:allowed,warnings:[]}
  },signal,force)
  assert.ok((await get()).rows.length)
  problem=502;clock=30000
  assert.equal((await get(true)).rows.length,0)
  problem=undefined;clock+=16000
  assert.ok((await get()).rows.length)
  problem=403
  assert.equal((await get(true)).rows.length,0)
  clock+=60001;problem=502
  await assert.rejects(cached('a',raw,async read=>{await read('/jobs')},signal),/read failed/)
})

test('cancelled clients cannot receive stale details and repeated refreshes cannot advance their observation time',async()=>{
  let clock=0
  const cached=createVbrWorkloadCache(()=>clock,()=>60000)
  const signal=new AbortController().signal
  const raw=async()=>{}
  const first={rows:[{id:'object'}],asOf:now.toISOString(),complete:true,warnings:[]}
  assert.deepEqual(await cached('a',raw,async()=>first,signal),first)
  const timedOut=async()=>{throw new DOMException('Timed out','AbortError')}
  clock=70000
  assert.equal((await cached('a',raw,timedOut,signal)).asOf,first.asOf)
  const closed=new AbortController()
  closed.abort()
  await assert.rejects(cached('a',raw,timedOut,closed.signal),{name:'AbortError'})
  clock=120001
  await assert.rejects(cached('a',raw,timedOut,signal),{name:'AbortError'})
})

test('protected directory enrichment preserves verified inventory facts and accepts newer detail', () => {
  const job = {id:id(1),name:'Cloud protection',href:'/vbr/jobs/'+id(1)}
  const lastProtection = '2026-11-22T12:00:00Z'
  const snapshotRows = ['matched','missing','newer','expired'].map(key=>({key,protected:true,lastProtection,lastBackupJob:job}))
  const inventory = {rows:snapshotRows,complete:true}
  const rows = [
    {key:'matched',protected:true,lastProtection:null,jobs:[job],status:'current'},
    {key:'newer',protected:true,lastProtection:'2026-11-23T12:00:00Z'},
    {key:'expired',protected:false,lastProtection:null},
  ]
  const partial = enrichProtectedRows(inventory,{rows,complete:false})
  assert.deepEqual(partial.rows[0],{...rows[0],lastProtection,lastBackupJob:job})
  assert.equal(partial.rows[1].lastBackupJob,undefined)
  assert.equal(partial.rows[1].lastProtection,rows[1].lastProtection)
  assert.deepEqual(partial.rows[2],rows[2])
  assert.equal(partial.rows[3].key,'missing')
  const complete = enrichProtectedRows(inventory,{rows,complete:true})
  assert.equal(complete.rows.length,3)
})

test('protected directory matches the donut by ID and uses only verified inventory evidence',()=>{
  const {vbrInventory}=require('../lib/overview/inventory.ts')
  const backupKey=(n,b)=>id(n)+'|'+id(b)
  const record=(n,b,extras={})=>({id:id(n),objectId:'native-'+n,name:'EFS / '+n,backupId:id(b),platformName:'AWS',
    type:'ExternalPlatformValue6',restorePointsCount:1,...extras})
  const snapshot={data:[record(1,50),record(1,51,{jobId:id(91),jobName:'Newer backup job'}),record(2,50),record(2,51),
    record(3,50,{type:'ExternalPlatformValue5'}),record(4,50,{restorePointsCount:0}),record(5,50,{restorePointsCount:null})],
    fetchedAt:now.toISOString(),objectsComplete:true,latest:{
      [backupKey(1,50)]:{state:'verified',creationTime:'2026-11-20T03:00:00Z'},
      [backupKey(1,51)]:{state:'verified',creationTime:'2026-11-27T03:00:00Z'},
      [backupKey(2,50)]:{state:'verified',creationTime:'2026-11-20T03:00:00Z'},
    }, backups:{data:[{id:id(50),jobId:id(90)},{id:id(51),jobId:id(91)}]}}
  const plain=protectedVbrWorkloads(snapshot,undefined,+now), directory=protectedVbrWorkloads(snapshot,'vbr-aws-efs',+now)
  const groups=vbrInventory(snapshot).groups
  assert.equal(plain.rows.length,groups.reduce((n,g)=>n+g.count,0))
  assert.equal(directory.rows.length,groups.find(g=>g.id==='vbr-aws-efs').count)
  const [first,second]=directory.rows
  assert.deepEqual(first.aliases,[id(1),'native-1'])
  assert.equal(first.lastProtection,'2026-11-27T03:00:00.000Z')
  assert.equal(first.lastBackupJob.name,'Newer backup job')
  assert.equal(first.lastBackupJob.href,'/vbr/jobs/'+id(91))
  assert.equal(new URL(first.objectHref,'https://local.invalid').searchParams.get('objectId'),id(1))
  assert.deepEqual(first.jobs,[])
  assert.equal(second.lastProtection,null)
  assert.equal(second.lastBackupJob,undefined)
  assert.equal(directory.rows.every(r=>r.protected && r.status==='unknown'),true)
  assert.equal(directory.complete,false)
  assert.equal(directory.warnings[0],'One workload has an unknown restore point count.')
})

test('identifies the first missed scheduled time, including selected days and UTC-normalized sources', () => {
  const point = '2026-11-25T23:32:00Z'
  assert.equal(firstDue(daily, point, +now), null)
  const supported = {...daily,completedStarts:['2026-11-25T23:00:04Z','2026-11-27T23:00:12Z']}
  assert.deepEqual(firstDue(supported,point,+now), {time:date('2026-11-26T23:00:00Z'),lowerBound:false})
  assert.deepEqual(firstDue({...daily,days:[1,3,6]},point,+now), {time:date('2026-11-28T23:00:00Z'),lowerBound:false})
  const periodic = {mode:'periodic',anchor:'2026-11-28T20:00:00Z',minutes:120}
  assert.equal(firstDue(periodic,'2026-11-27T17:42:00Z',+now).time,date('2026-11-27T18:00:00Z'))
})

test('numeric offsets changing at DST cannot manufacture the first missed slot', () => {
  const clock = date('2026-10-29T10:30:00Z')
  const schedule = {...daily,wallTime:'08:00',anchor:'2026-10-30T08:00:00+00:00',lastRun:'2026-10-28T08:00:04+00:00'}
  const due = firstDue(schedule,'2026-10-23T08:20:00+01:00',clock)
  assert.deepEqual(due,{time:date('2026-10-28T08:00:00Z'),lowerBound:true})
  assert.equal(firstDue({...schedule,lastRun:null},'2026-10-23T08:20:00+01:00',clock),null)
})

test('first-backup waiting requires an assigned, verified absence and has no invented start time', () => {
  const job = {id:id(1),name:'A',href:'/vbr/jobs/'+id(1)}
  const row = () => ({status:'unknown',dueAt:null,lastProtection:null,jobs:[]})
  for(const [assignments,empty,complete] of [[[],true,true],[[{job,schedule:daily}],false,true],[[{job,schedule:daily}],true,false]]){
    const item=row(); assess(item,assignments,empty,complete,+now); assert.equal(item.status,'unknown')
  }
  const waiting=row(); assess(waiting,[{job,schedule:daily}],true,true,+now)
  assert.equal(waiting.status,'awaiting-first'); assert.equal(waiting.dueAt,null)
  const protectedRow={...row(),lastProtection:'2026-11-27T09:15:00Z'}
  const later={mode:'periodic',minutes:24*60,anchor:'2026-11-28T14:00:00Z'}
  const earlier={mode:'periodic',minutes:24*60,anchor:'2026-11-28T10:00:00Z'}
  assess(protectedRow,[{job,schedule:later},{job:{...job,id:id(2)},schedule:earlier}],false,true,+now)
  assert.equal(protectedRow.dueAt,'2026-11-27T10:00:00.000Z')
  assert.equal(protectedRow.jobs[0].id,id(2));assert.equal(protectedRow.dueJobId,id(2))
  assert.equal(vbrSchedule({isDisabled:true,schedule:{runAutomatically:true}}, {nextRun:daily.anchor}),null)
  assert.equal(vbmSchedule({isEnabled:true,nextRun:daily.anchor,schedulePolicy:{scheduleEnabled:true,backupWindowEnabled:true}}),null)
})

test('VBR joins VM references inside a manager, retains recent point IDs and separates previous producing jobs',async()=>{
  const object = (n,more={})=>({id:id(n),objectId:'vm-'+n,name:'Repeated display name',backupId:id(50),path:'vc-a/dc',platformName:'VMware',type:'VM',restorePointsCount:2,...more})
  const vm=n=>({objectId:'vm-'+n,type:'VirtualMachine',name:'Repeated display name',hostName:'vc-a',platform:'VSphere'})
  const old={id:id(30),name:'Former direct job',isDisabled:true}
  const active={id:id(31),name:'Current job',isDisabled:false,virtualMachines:{includes:[vm(1),vm(2),vm(3),vm(4),vm(5)]},
    schedule:{runAutomatically:true,periodically:{isEnabled:true,frequency:4,periodicallyKind:'Hours'}}}
  const saved={data:[object(1),object(3,{restorePointsCount:0,lastRunFailed:false}),object(4,{restorePointsCount:0}),object(5)],objectsComplete:true,
    latest:{},backups:{data:[{id:id(50),jobId:old.id}]},apiRevision:'1.3-rev2'}
  const read=async path=>{
    const url=new URL(path,'https://vbr.invalid')
    if(url.pathname==='/api/v1/jobs')return {data:[old,active]}
    if(url.pathname==='/api/v1/jobs/states')return {data:[{id:active.id,nextRun:'2026-11-28T20:00:00Z',status:'Stopped'}]}
    if(url.pathname==='/api/v1/backups')return {data:[{id:id(50),jobId:old.id}]}
    if(url.pathname.includes(id(1)))return {data:[{id:id(60),backupId:id(50),creationTime:'2026-11-24T10:11:00Z'}]}
    if(url.pathname.includes(id(5)))throw new Error('read unavailable')
    return {data:[]}
  }
  const result=await loadVbrWorkloads(read,'VBR',now,saved)
  const find=n=>result.rows.find(r=>r.aliases.includes('vm-'+n))
  const actual=find(1)
  assert.equal(actual.status,'overdue');assert.equal(actual.jobs[0].id,active.id);assert.equal(actual.lastBackupJob.id,old.id)
  assert.deepEqual(actual.pointIds,[id(60)]);assert.match(actual.objectHref,/objectId=/)
  assert.equal(find(2).status,'awaiting-first'); assert.equal(find(2).objectHref,null)
  assert.equal(find(3).status,'unknown');assert.equal(find(4).status,'awaiting-first')
  assert.equal(find(5).status,'unknown');assert.equal(find(5).lastProtection,null)
  const partial=await loadVbrWorkloads(read,'VBR',now,{...saved,objectsComplete:false})
  assert.ok(!partial.rows.some(r=>r.aliases.includes('vm-2')))
})

test('VB365 matches only native identities in the same organization, distinguishes deleted evidence and excludes selected users',async()=>{
  const orgA=id(10),orgB=id(11),job=id(20)
  const protectedUsers=[1,2,3,4].map(n=>({id:'opaque-'+n,msid:id(n),displayName:'Same name',organizationId:n===2 ? orgB : orgA}))
  const ref=n=>({type:'User',user:{id:id(n),displayName:'Same name'},oneDrive:true})
  const read=async path=>{
    const url=new URL(path,'https://vbm.invalid')
    let results=[]
    if(url.pathname==='/v8/Jobs')results=[{id:job,name:'OneDrive nightly',organizationId:orgA,isEnabled:true,backupType:'SelectedItems',nextRun:'2026-11-29T00:00:00Z',
      schedulePolicy:{scheduleEnabled:true,type:'Periodically',periodicallyEvery:'Hours4'}}]
    if(url.pathname==='/v8/Organizations')results=[{id:orgA,name:'Main'},{id:orgB,name:'Other'}]
    if(url.pathname==='/v8/ProtectedUsers')results=protectedUsers
    if(url.pathname.endsWith('/SelectedItems'))results=[ref(1),ref(3),ref(4),ref(5)]
    if(url.pathname.endsWith('/ExcludedItems'))results=[ref(4)]
    if(url.pathname==='/v8/RestorePoints'){
      const n=Number(url.searchParams.get('userId').slice(7))
      results=[{id:'point-'+n,jobId:job,organizationId:n===2? orgB :orgA,backupTime:'2026-11-24T10:11:00Z',isDeleted:n===3}]
    }
    return {results}
  }
  const result=await loadVbmWorkloads(read,now)
  const find=n=>result.rows.find(r=>r.aliases.includes(id(n)))
  assert.equal(find(1).status,'overdue');assert.equal(find(1).lastProtection,'2026-11-24T10:11:00Z')
  assert.equal(find(1).subtypeLabel,'Main');assert.equal(find(1).jobs[0].href,'/vbm/jobs/'+job+'/sessions')
  assert.ok(find(1).objectHref.includes('opaque-1'));assert.equal(find(1).lastBackupJob.id,job)
  assert.equal(find(2).jobs.length,0);assert.equal(find(3).status,'unknown');assert.equal(find(4).jobs.length,0)
  assert.equal(find(5).status,'awaiting-first');assert.equal(find(5).lastProtection,null)
})
