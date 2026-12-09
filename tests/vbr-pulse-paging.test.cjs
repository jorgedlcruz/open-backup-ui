// Open Backup UI v1.5.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const ts=require('typescript')
const fs=require('node:fs')
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true},
}).outputText,file)
const {createVbrHistoryPager}=require('../lib/overview/vbr-history-pager.ts')
const {createVbrHistoryEligibility}=require('../lib/overview/vbr-history-eligibility.ts')
const {loadVbrHistory}=require('../lib/overview/load-history.ts')
const {TopologyRequestError}=require('../lib/topology/load.ts')
const start=Date.parse('2026-11-28T21:22:00Z')
const id=i=>'11111111-1111-1111-1111-'+String(i).padStart(12,'0')
const session=i=>({id:id(i),sessionType:i%5?'BackupJob':'RestoreVm',creationTime:i%3?'2026-11-27T22:00:00Z':'2026-11-02T22:00:00Z',
  state:'Stopped',result:{result:i%2?'Success':'Failed'},platformName:'VMware'})
const page=(skip,total,data)=>({data,pagination:{skip,count:data.length,limit:200,total}})
const count=s=>s.days.reduce((n,x)=>n+Object.values(x.counts).reduce((a,b)=>a+b,0),0)

test('30-day summaries enumerate more than 10,000 native records across bounded requests and warm shorter pinned windows',async()=>{
  let now=start
  const next=createVbrHistoryPager(()=>now,3)
  const offsets=[],bounds=new Set(),total=11323
  async function read(path) {
    const u=new URL(path,'https://vbr.invalid'), skip=Number(u.searchParams.get('skip')), limit=Number(u.searchParams.get('limit'))
    offsets.push(skip)
    bounds.add(u.searchParams.get('createdAfterFilter')+'|'+u.searchParams.get('createdBeforeFilter'))
    const data=Array.from({length:Math.min(limit,total-skip)},(_,i)=>session(skip+i))
    return {data,pagination:{skip,limit,total,count:data.length}}
  }
  let result
  do {
    const calls=offsets.length
    result=await next('first','jobs',read)
    assert.ok(offsets.length-calls<=3)
    if(result.paging) {
      assert.equal(result.paging.scanned,offsets.length*1000)
      assert.equal(result.paging.hasMore,true)
      assert.equal(result.value.complete,false)
      assert.equal(result.ranges,undefined)
    }
    now+=60_000
  } while(result.paging)
  const jobs=Array.from({length:total},(_,i)=>i).filter(i=>i%5)
  assert.equal(result.observedAt,new Date(start).toISOString())
  assert.equal(result.value.complete,true)
  assert.equal(count(result.value),jobs.length)
  for(const days of [1,7,14]) assert.equal(count(result.ranges[days]),jobs.filter(i=>i%3).length)
  assert.equal(bounds.size,1)
  assert.deepEqual(offsets,Array.from({length:Math.ceil(total/1000)},(_,i)=>i*1000))
})

test('a retry resumes the uncommitted page, shares active batches across tabs and keeps principals and modes isolated',async()=>{
  const next=createVbrHistoryPager(()=>start,1)
  let resolve, calls=0
  const first=next('a','jobs',()=>{calls++;return new Promise(r=>{resolve=r})})
  const second=next('a','jobs',()=>{throw Error('duplicate request')})
  resolve(page(0,2,[session(1)]))
  const [a,b]=await Promise.all([first,second])
  assert.deepEqual(a,b)
  assert.equal(calls,1)
  async function empty(path) {
    assert.equal(new URL(path,'https://test.invalid').searchParams.get('skip'),'0')
    return page(0,0,[])
  }
  assert.equal((await next('b','jobs',empty)).value.complete,true)
  assert.equal((await next('a','objects',empty)).value.complete,true)
  const failure=await next('a','jobs',async()=>{throw Error('VBR unavailable')})
  assert.equal(failure.paging.scanned,1)
  assert.ok(failure.paging.retryAfterMs>0)
  let finalOffset
  const completed=await next('a','jobs',async path=>{finalOffset=new URL(path,'https://test.invalid').searchParams.get('skip');return page(1,2,[session(2)])})
  assert.equal(finalOffset,'1')
  assert.equal(count(completed.value),2)
  assert.equal(completed.value.complete,true)
})

test('inconsistent or duplicate pages are retried at the same offset and never become complete history',async()=>{
  for(const nextPage of [page(1,2,[session(1)]),page(2,2,[session(2)]),page(1,3,[session(2)]),page(1,2,[])]) {
    const next=createVbrHistoryPager(()=>start,1)
    await next('a','jobs',async()=>page(0,2,[session(1)]))
    for(let attempt=1;attempt<=3;attempt++) {
      const result=await next('a','jobs',async()=>nextPage)
      assert.equal(result.paging.scanned,1)
      assert.equal(result.paging.hasMore,attempt<3)
      assert.equal(result.value.complete,false)
      assert.equal(count(result.value),1)
    }
    assert.equal((await next('a','jobs',async()=>page(0,0,[]))).value.complete,true)
  }
})

test('a denied page clears its checkpoint and a subsequent authorized read starts again at zero',async()=>{
  const next=createVbrHistoryPager(()=>start,1)
  await next('a','jobs',async()=>page(0,2,[session(1)]))
  for(const code of [401,403]) {
    const denied=new TopologyRequestError('Denied',code)
    await assert.rejects(next('a','jobs',async()=>{throw denied}),e=>e===denied)
    const result=await next('a','jobs',async path=>{
      assert.equal(new URL(path,'https://unit.invalid').searchParams.get('skip'),'0')
      return page(0,1,[session(2)])
    })
    assert.equal(count(result.value),1)
  }
})

test('jobs include failed first runs and retained historical job IDs and exclude unlinked plugins and job-related service work',async()=>{
  const owners={available:true,complete:true,jobIds:new Set([id(21),id(22)]),jobNames:new Map([[id(21),'Directory backups']]),jobCategories:new Map([[id(21),'vbr-aws-vpc']])}
  const data=[
    {...session(1),platformName:null,jobId:id(21).toUpperCase(),state:'Stopped',result:{result:'Failed'}},
    {...session(2),jobId:id(22),sessionType:'ReplicaJob'}, {...session(3),jobId:id(88),sessionType:'PlatformBackupJob'},
    {...session(4),jobId:id(21),sessionType:'PlatformServiceJob'}, {...session(6),sessionType:'EndpointBackup'},
  ]
  const result=await createVbrHistoryPager(()=>start)('scope','jobs',async()=>page(0,data.length,data),7,async()=>({eligibility:owners}))
  assert.equal(result.value.workloadLinked,true)
  assert.equal(result.value.complete,true)
  assert.equal(count(result.value),2)
  assert.equal(result.value.attention.failed,2)
  assert.equal(result.value.attention.rows.find(row=>row.jobId===id(21)).name,'Directory backups')
  assert.equal(result.value.attention.rows.find(row=>row.jobId===id(22)).href,'/vbr/sessions/'+id(2))
  assert.equal(result.value.days[0].counts.failed,2)
  assert.deepEqual(Object.keys(result.ranges),['1'])
  const detail=await loadVbrHistory(async()=>page(0,data.length,data),'jobs',7,new Date(start),undefined,undefined,owners)
  assert.deepEqual(detail.rows.map(row=>row.id),['vbr:'+id(1),'vbr:'+id(2)])
  assert.equal(detail.rows[0].category,'vbr-aws-vpc')
  const absent=await createVbrHistoryPager(()=>start)('scope','jobs',async()=>{throw Error('must not scan history')},30,
    async()=>({eligibility:{available:false,complete:false,jobIds:new Set()}}))
  assert.equal(absent.value.available,false)
  assert.equal(absent.value.complete,false)
  assert.ok(absent.value.warnings.length)
})

test('object detail and aggregate use the same pinned assignment and positive parent IDs even if the parent started before the period',async()=>{
  const resolve=createVbrHistoryEligibility(()=>start,1)
  const jobs=[id(600),id(700)],calls=[],now=new Date(start)
  let sourceReads=0
  const load=async()=>{sourceReads++;return {available:true,complete:true,jobIds:new Set(jobs),jobCategories:new Map([[jobs[0],'vbr-aws-vpc'],[jobs[1],'vbr-computers']])}}
  async function parentRead(path) {
    const url=new URL(path,'https://example.invalid'), owner=url.searchParams.get('jobIdFilter')
    assert.equal(url.searchParams.has('createdAfterFilter'),false)
    assert.equal(url.searchParams.get('createdBeforeFilter'),new Date(start+1).toISOString())
    calls.push(owner)
    return page(0,3,[
      {...session(owner===jobs[0]?1:2),platformName:null,jobId:owner,creationTime:'2026-10-25T00:00:00Z'},
      {...session(90),jobId:id(888)}, {...session(91),jobId:owner,sessionType:'ConfigurationBackup'},
    ])
  }
  const query=()=>resolve('operator',now,'objects',load,parentRead)
  const prep=await query()
  assert.equal(prep.paging.hasMore,true)
  const resolved=await query()
  assert.equal(resolved.eligibility.complete,true)
  assert.deepEqual([...resolved.eligibility.parentIds].sort(),[id(1),id(2)])
  assert.equal(sourceReads,1)
  assert.deepEqual(calls,jobs)
  const tasks=[1,2,90,91].map((parent,i)=>({...session(100+i),platformName:null,sessionType:'BackupJob',creationTime:'2026-11-28T12:00:00Z',sessionId:id(parent),type:'Backup'}))
  tasks[1].objectType='VM'
  tasks[1].platformType='VMware'
  const read=async()=>page(0,4,tasks)
  const paging=createVbrHistoryPager(()=>start)
  const result=await paging('operator','objects',read,1,query)
  assert.equal(count(result.value),2)
  const detail=await loadVbrHistory(read,'objects',1,now,undefined,undefined,resolved.eligibility)
  assert.deepEqual(detail.rows.map(row=>row.sessionId),[id(1),id(2)])
  assert.deepEqual(detail.rows.map(row=>row.category),['vbr-aws-vpc','vbr-vms'])
  assert.equal(calls.length,2)
})

test('assigned-job scans use each native job cursor independently while offsets and membership remain stable within that job',async()=>{
  const next=createVbrHistoryPager(()=>start,1), jobs=[id(401),id(402)], visited=[]
  const eligibility={available:true,complete:true,jobIds:new Set(jobs)}
  async function read(path) {
    const u=new URL(path,'https://vbr.invalid'),owner=u.searchParams.get('jobIdFilter'),skip=Number(u.searchParams.get('skip'))
    assert.ok(jobs.includes(owner))
    visited.push([owner,skip])
    if(owner===jobs[0]) return page(skip,2001,Array.from({length:Math.min(1000,2001-skip)},(_,i)=>({
      ...session(skip+i),jobId:owner,sessionType:'BackupJob',
    })))
    // Related rows returned by a loose vendor query may not be counted twice
    // under a different owner, even when that unexpected row is itself eligible.
    return page(0,2,[{...session(1999),jobId:jobs[0]}, {...session(3001),jobId:owner}])
  }
  let result
  do { result=await next('authorized','jobs',read,30,async()=>({eligibility})) } while(result.paging?.hasMore)
  assert.equal(result.value.complete,true)
  assert.equal(count(result.value),2002)
  assert.deepEqual(visited,[[jobs[0],0],[jobs[0],1000],[jobs[0],2000],[jobs[1],0]])
})

test('an unreadable parent collection retries, reports unavailable, and cannot masquerade as zero protected tasks',async()=>{
  const resolve=createVbrHistoryEligibility(()=>start,2)
  const owners={jobIds:new Set([id(600)]),available:true,complete:true}
  let requests=0
  const next=()=>resolve('scope',new Date(start),'objects',async()=>owners,async()=>{requests++;throw Error('Source unavailable')})
  for(let attempt=1;attempt<3;attempt++) {
    const part=await next()
    assert.equal(part.paging.hasMore,true)
    assert.ok(part.paging.retryAfterMs>0)
  }
  const partial=await next()
  assert.equal(partial.paging,undefined)
  assert.equal(partial.eligibility.available,false)
  assert.equal(partial.eligibility.complete,false)
  const cached=await next()
  assert.equal(cached.eligibility.available,false)
  assert.equal(requests,3)
})
