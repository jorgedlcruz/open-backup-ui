// Open Backup UI v1.5.0
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const {test} = require('node:test')
require.extensions['.ts'] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,file)
const {callMcpTool, listMcpTools, isMcpReadPath} = require('../lib/mcp/catalog')
const id = '47749fa0-3630-40cb-97d3-14f260d310da'

function fixture(sources, load) {
  const paths=[]
  return {sources,paths,read:async(p,request)=>{
    paths.push(request.path)
    assert.ok(sources.includes(p))
    assert.ok(isMcpReadPath(p,request.path),request.path)
    return load(request.path,p)
  }}
}

test('inspection MCP tools are granted only to VBR, preserve exact UTC cells and paginate the underlying evidence', async()=>{
  const {selectInspection}=require('../lib/protection-inspection/model')
  const {parseInspectionQuery}=require('../lib/protection-inspection/query')
  const {inspectionMcpSummary,inspectionMcpEvidence}=require('../lib/protection-inspection/mcp')
  const rowId='vm:A+B',jobId='job-123',date='2026-12-08',sessionId='run-1',taskId='task-1'
  const event={id:'e1',at:date+'T03:01:00Z',status:'success',jobId,jobName:'Nightly',sessionId,taskId,
    sizeBytes:45,sizeKind:'processed',href:'/vbr/sessions/'+sessionId+'?task='+taskId,rawLog:'sensitive'}
  const snapshot={mode:'tasks',asOf:'2026-12-09T07:00:00Z',days:7,inventoryComplete:true,warnings:[],rows:[
    {id:rowId,name:'A + B',type:'Virtual machine',complete:false,href:'/vbr/protected-data/'+rowId,
      jobs:[{id:jobId,name:'Nightly'}],events:[event,{...event,id:'e2',at:date+'T03:03:00Z',status:'warning'}]},
  ]}
  const ctx=fixture(['vbr'],path=>{
    const parsed=parseInspectionQuery(new URL(path,'http://local').searchParams)
    assert.ok(parsed)
    const page=selectInspection(snapshot,parsed.filters,parsed.offset,parsed.limit)
    return parsed.format==='summary' ? inspectionMcpSummary(page) : inspectionMcpEvidence(page,parsed.eventOffset,parsed.eventLimit)
  })
  const result=await callMcpTool('inspect_protection',{mode:'tasks',search:'A + B',type:'Virtual machine',jobId},ctx)
  assert.equal(result.asOf,snapshot.asOf)
  assert.equal(result.rows[0].id,rowId)
  assert.equal(result.rows[0].complete,false)
  assert.deepEqual(result.rows[0].observedDays,[{date,count:2,state:'warning'}])
  assert.equal(result.rows[0].events,undefined)
  assert.equal(result.nextOffset,null)
  const cell={mode:'tasks',rowId,date,jobId,limit:1}
  const first=await callMcpTool('get_inspection_evidence',cell,ctx)
  assert.equal(first.total,2)
  assert.equal(first.nextOffset,1)
  assert.equal(first.events[0].id,'e2')
  const next=await callMcpTool('get_inspection_evidence',{...cell,offset:first.nextOffset},ctx)
  assert.equal(next.nextOffset,null)
  assert.equal(next.events[0].href,event.href)
  assert.equal(next.events[0].taskId,taskId)
  assert.equal(next.events[0].sizeKind,'processed')
  assert.doesNotMatch(JSON.stringify(next),/sensitive|rawLog/)
  const noData=await callMcpTool('get_inspection_evidence',{...cell,date:'2026-12-07'},ctx)
  assert.equal(noData.state,'unknown')
  assert.equal(noData.row.id,rowId)
  const chosen = {status:['failed','warning'],hide:['empty','successOnly']}
  const matched = await callMcpTool('inspect_protection',{mode:'tasks',jobId,...chosen},ctx)
  assert.deepEqual(matched.rows[0].observedDays,[{date,count:2,state:'warning'}])
  assert.deepEqual(matched.rows[0].outcomeCounts,{success:1,warning:1})
  const query = new URL(ctx.paths.at(-1),'http://local').searchParams
  assert.deepEqual(query.getAll('status'), chosen.status)
  assert.deepEqual(query.getAll('hide'), chosen.hide)
  const failed = await callMcpTool('inspect_protection',{mode:'tasks',status:'failed'},ctx)
  assert.equal(failed.total,0)
  const filteredEvidence = await callMcpTool('get_inspection_evidence',{...cell,...chosen,offset:1},ctx)
  assert.equal(filteredEvidence.events[0].id,'e1')
  for(const args of [{mode:'points',days:90},{mode:'points',status:'warning'},{mode:'tasks',hide:'bad'},{mode:'jobs',status:[]},{mode:'jobs',status:'retained'}])
    await assert.rejects(callMcpTool('inspect_protection',args,ctx),{code:'invalid_arguments'})
  for(const name of ['inspect_protection','get_inspection_evidence']) {
    assert.ok(!listMcpTools(['vbm','one']).some(tool=>tool.name===name))
    await assert.rejects(callMcpTool(name,{},fixture(['vbm'],()=>assert.fail())),{code:'unknown_tool'})
  }
  await assert.rejects(callMcpTool('get_inspection_evidence',{...cell,date:'2026-02-30'},ctx),{code:'invalid_arguments'})
  await assert.rejects(callMcpTool('get_inspection_evidence',{...cell,days:90},ctx),{code:'invalid_arguments'})
  const path=ctx.paths[0]
  assert.equal(isMcpReadPath('vbr',path.replace('days=7','days=90')),false)
  assert.equal(isMcpReadPath('vbm',path),false)
  for (const extra of ['&refresh=true','&format=page','&sourceId=elsewhere','&eventLimit=100','&limit=1','&status=bad','&hide=maybe','&status='])
    assert.equal(isMcpReadPath('vbr',path+extra),false,extra)
  assert.equal(isMcpReadPath('vbr',path.replace('mode=tasks','mode=points')+'&hide=empty'),false)
})

test('inspection summaries keep a usable next offset when a dense 30-day page exceeds the MCP byte budget',()=>{
  const {inspectionMcpSummary}=require('../lib/protection-inspection/mcp')
  const {inspectionDates}=require('../lib/protection-inspection/model')
  const asOf='2026-12-09T07:00:00Z',dates=inspectionDates(asOf,30)
  const rows=Array.from({length:50},(_,i)=>({id:String(i),name:'VM '+i,type:'VM',complete:true,jobs:[],
    events:dates.map(at=>({id:at,at:at+'T07:00:00Z',status:'retained'}))}))
  const out=inspectionMcpSummary({mode:'points',asOf,days:30,dates,inventoryComplete:true,warnings:[],rows,total:125,offset:50,nextOffset:100})
  assert.ok(out.rows.length>0 && out.rows.length<50)
  assert.equal(out.nextOffset,50+out.rows.length)
  assert.equal(out.rows[0].observedDays.length,30)
})

test('discovery, invocation and the transport all enforce the granted platforms and exact routes', async()=>{
  assert.deepEqual(listMcpTools([]),[])
  const names=listMcpTools(['one']).map(t=>t.name)
  assert.ok(names.includes('list_alarms'))
  assert.ok(!names.includes('list_jobs'))
  const tools=listMcpTools(['vbr','vbm','one','vro'])
  assert.ok(tools.every(t=>t.annotations.readOnlyHint && t.inputSchema.type==='object' && t.inputSchema.additionalProperties===false))
  const ctx=fixture(['vbr'],()=>{throw Error('unexpected read')})
  for(const args of [{platform:'vbm'},{platform:'vbr',limit:50000},{platform:'vbr',path:'/api/vbr/identity'}])
    await assert.rejects(callMcpTool('list_jobs',args,ctx),{code:'invalid_arguments'})
  await assert.rejects(callMcpTool('list_alarms',{},ctx),{code:'unknown_tool'})
  await assert.rejects(callMcpTool('read_view',{dataset:'one_report_catalog'},ctx),{code:'invalid_arguments'})
  assert.equal(ctx.paths.length,0)
  for(const path of ['/api/vbm/jobs','/api/vbr/repositories?credentials=1','/api/vbr/identity','https://localhost/api/vbr/proxies','//elsewhere/api/vbr/proxies','/api/vbr/operations?range=7d&range=30d','/api/vbr/investigation/jobs/../identity','/api/vbr/proxies#fragment','/api/vbr/investigation/jobs/'+id+'?range=all'])
    assert.equal(isMcpReadPath('vbr',path),false,path)
  assert.equal(isMcpReadPath('vbr','/api/vbr/investigation/jobs/'+id+'?range=30d'),true)
  assert.equal(isMcpReadPath('vbm','/api/vbm/protected-operations?id=..&type=Site'),false)
})

test('daily job results and session pages retain coverage and never expose raw job configuration or logs',async()=>{
  const ctx=fixture(['vbr'],()=>({job:{id,name:'Nightly',password:'secret'},sessions:{data:[
    {id:'first',jobId:id,state:'Stopped',name:'Nightly',result:{result:'Warning',message:'private'},creationTime:'2026-11-29T00:10:00Z'},
    {id:'second',jobId:id,state:'Stopped',name:'Nightly',result:{result:'Failed',message:'sensitive'},creationTime:'2026-11-29T01:10:00Z'},
    {id:'unrelated',jobId:'unrelated',name:'Another job',result:{result:'Success'},creationTime:'2026-11-29T01:11:00Z'}
  ],available:true,complete:false},sourceKey:'secret'}))
  const data=await callMcpTool('get_job',{platform:'vbr',jobId:id,limit:1},ctx)
  assert.equal(data.daily[0].succeededOrWarningPercent,50)
  assert.equal(data.sessions.complete,false)
  assert.equal(data.sessions.nextOffset,1)
  assert.equal(data.sessions.matchingLoaded,2)
  assert.deepEqual(data.job,{name:'Nightly',id})
  assert.doesNotMatch(JSON.stringify(data),/secret|private|sensitive/)
  const next=await callMcpTool('get_job',{platform:'vbr',jobId:id,limit:1,offset:1},ctx)
  assert.equal(next.sessions.items[0].id,'second')
  assert.equal(next.sessions.nextOffset,null)
})

test('workload paging applies filters first and retains job relationships and recovery-point metadata only',async()=>{
  const ctx=fixture(['vbm'],path=>path.includes('/pulse-workloads')?{rows:[
    {id:'a',name:'Amy',type:'Users',category:'vbm-User',status:'current',jobs:[]},
    {id:'b',name:'Bob',type:'Users',category:'vbm-User',status:'overdue',jobs:[{id,name:'Daily',password:'private'}]}],complete:true}:
    {object:{id:'tenant:obj',type:'User',name:'Bob'},points:{data:[{id:'p',isExchange:true,mailContent:'private'}],complete:true}})
  const rows=await callMcpTool('list_workloads',{platform:'vbm',search:'Bob',workloadType:'Users',status:'overdue',jobId:id},ctx)
  assert.deepEqual(rows.items[0].jobs,[{id,name:'Daily'}])
  assert.equal(rows.matchingLoaded,1)
  const points=await callMcpTool('get_workload_restore_points',{platform:'vbm',id:'tenant:obj',objectType:'User'},ctx)
  assert.equal(points.items[0].isExchange,true)
  assert.doesNotMatch(JSON.stringify(points),/private/)
  await assert.rejects(callMcpTool('get_workload_restore_points',{platform:'vbm',id:'tenant:obj'},ctx),{code:'invalid_arguments'})
})

test('session tool uses scoped investigation routes and verifies the returned identity',async()=>{
  const sessionId='c1d12a01-1022-406f-90a4-f30971e6980f'
  const ctx=fixture(['vbr','vbm'],()=>({session:{id:sessionId,jobId:id},tasks:{data:[]},logs:{data:[{type:'Warning',message:'secret'}]}}))
  const vb=await callMcpTool('get_session',{platform:'vbm',sessionId,jobId:id},ctx)
  const vbr=await callMcpTool('get_session',{platform:'vbr',sessionId},ctx)
  assert.deepEqual(ctx.paths,['/api/vbm/investigation/sessions/'+sessionId+'?jobId='+id,'/api/vbr/investigation/sessions/'+sessionId])
  assert.deepEqual(vb.events.items,[{type:'Warning'}])
  assert.deepEqual(vbr.tasks.items,[])
  await assert.rejects(callMcpTool('get_session',{platform:'vbr',sessionId:id},ctx),{code:'source_unavailable'})
})

test('VB365 missed counts and paginated workload details use the same observation',async()=>{
  const asOf='2026-12-08T07:46:17.422Z'
  const rows=['one','two','three','four'].map(id=>({id,status:'overdue',jobs:[]}))
  rows.push({id:'undetermined',status:'unknown',jobs:[]})
  let summary={updatedAt:asOf,value:{overdue:4,awaitingFirst:0,unknown:1,complete:false}}
  const ctx=fixture(['vbm'],path=>{
    if(path==='/api/vbm/pulse-summary') return {missed:{updatedAt:'2026-12-07T23:00:00Z',value:{overdue:7}}}
    if(path==='/api/vbm/pulse-workloads?summary=true') {
      if(!summary) throw Error('workloads unavailable')
      return summary
    }
    if(path==='/api/vbm/pulse-workloads') return {asOf,rows,complete:false}
    return {}
  })
  const overview=async()=>(await callMcpTool('get_protection_overview',{platform:'vbm'},ctx)).sources[0]
  const totals=await overview()
  const list=offset=>callMcpTool('list_workloads',{platform:'vbm',status:'overdue',offset,limit:2},ctx)
  const first=await list(0), second=await list(first.nextOffset)
  assert.equal(totals.missedUpdatedAt,first.asOf)
  assert.equal(totals.missed.overdue,first.matchingLoaded)
  assert.equal(totals.missed.overdue,first.items.length+second.items.length)
  assert.equal(totals.missed.complete,false)
  summary={updatedAt:asOf,value:{overdue:0,awaitingFirst:0,unknown:0,complete:true}}
  assert.equal((await overview()).missed.overdue,0)
  summary=null
  const unavailable=await overview()
  assert.equal(unavailable.missed,null)
  assert.equal(unavailable.missedUpdatedAt,null)
  for(const query of ['?summary=false','?summary=true&refresh=true','?summary=true&summary=true'])
    assert.equal(isMcpReadPath('vbm','/api/vbm/pulse-workloads'+query),false)
})

test('per-source Pulse preserves partial and unavailable history and the other platform response',async()=>{
  const ctx=fixture(['vbr','vbm'],(path,p)=>{
    if(p==='vbr')throw Error('sensitive endpoint detail')
    if(path.includes('pulse-summary')) return {inventory:{updatedAt:'2026-11-29T09:00:00Z',value:{groups:[{label:'Sites',count:7}],complete:true}},history:{}}
    return {available:false,complete:false,rows:[]}
  })
  const result=await callMcpTool('get_protection_overview',{mode:'objects'},ctx)
  assert.deepEqual(result.sources[0],{platform:'vbr',available:false})
  assert.equal(result.sources[1].history.available,false)
  assert.equal(result.sources[1].workloads.items[0].count,7)
  assert.equal(result.sources[1].inventoryUpdatedAt,'2026-11-29T09:00:00Z')
  assert.doesNotMatch(JSON.stringify(result),/sensitive/)
})

test('ONE alarm metadata and source-bound drilldown exclude comments, raw explanations, mutation tokens and source secrets',async()=>{
  const ctx=fixture(['one'],path=>path.includes('detail=1')?{template:{data:{id:3,name:'Missed backup',custom:'secret'}},history:{complete:true,data:[{alarmName:'Missed backup',comment:'secret'}]}}:
    {sourceKey:'a'.repeat(64),current:{complete:true,data:[{alarmName:'Missed backup',triggeredAlarmId:1,triggeredSubAlarmId:2,status:'Warning',revision:'secret'}]}})
  const alarms=await callMcpTool('list_alarms',{status:'warning'},ctx)
  assert.equal(alarms.items.length,1)
  assert.doesNotMatch(JSON.stringify(alarms),/secret/)
  const details=await callMcpTool('get_alarm',{parentId:1,childId:2,templateId:3},ctx)
  assert.equal(details.template.name,'Missed backup')
  assert.doesNotMatch(JSON.stringify(details),/secret|aaaaa/)
})

test('every discoverable dataset uses a bound route and projects only named scalar leaves', async()=>{
  const ctx=fixture(['vbr','vbm','one','vro'],()=>({proxies:{data:[{id,hostName:'backup',password:'secret',status:{token:'secret'}}],available:true,complete:false}}))
  const {views}=await callMcpTool('list_views',{},ctx)
  assert.ok(views.length>=20)
  for(const view of views) await callMcpTool('read_view',{dataset:view.name},ctx)
  const page=await callMcpTool('read_view',{dataset:'vb365_proxies'},ctx)
  assert.deepEqual(page.items,[{id,hostName:'backup'}])
  assert.equal(page.complete,false)
})

test('Recovery Orchestrator forwards the native page boundary and returns plan readiness only',async()=>{
  const ctx=fixture(['vro'],path=>{
    assert.equal(path,'/api/vro/plans?start=2&limit=1')
    return {total:4,data:[{id,name:'Recovery plan',lastTestResult:'Success',contactEmail:'private@example.invalid'}]}
  })
  const plans=await callMcpTool('list_recovery_plans',{offset:2,limit:1},ctx)
  assert.equal(plans.nextOffset,3)
  assert.deepEqual(plans.items,[{id,name:'Recovery plan',lastTestResult:'Success'}])
})

test('recent recovery snapshots retain upstream page limits independently of the MCP result page',async()=>{
  const snapshot={sessions:[{id,workload:'Exchange',state:'Stopped',details:'private restore event',context:{secret:true}}],hasMore:true}
  const ctx=fixture(['vbm'],path=>{
    assert.equal(path,'/api/vbm/recovery?action=sessions&offset=0&limit=100')
    return snapshot
  })
  const args={dataset:'vb365_recent_recoveries'}
  const data=await callMcpTool('read_view',args,ctx)
  assert.equal(data.nextOffset,null)
  assert.equal(data.complete,false)
  assert.equal(data.items[0].id,id)
  assert.doesNotMatch(JSON.stringify(data),/private|secret/)
  snapshot.hasMore=false
  assert.equal((await callMcpTool('read_view',args,ctx)).complete,true)
  delete snapshot.hasMore
  assert.equal((await callMcpTool('read_view',args,ctx)).complete,false)
})

test('VBR assessments preserve unknown recovery evidence and insufficient capacity samples',async()=>{
  const now=new Date().toISOString()
  const ctx=fixture(['vbr'],path=>path.includes('forecast') ? {historyAvailable:true,observations:[{id,at:now,capacityGB:100,freeGB:65}]}:
    {id,name:'VM 1',sourceName:'VBR',fetchedAt:now,warnings:[],complete:true,points:[{id,backupId:id,creationTime:now}]})
  const checks=await callMcpTool('assess_workload',{id},ctx)
  assert.equal(checks.score,null)
  assert.equal(checks.checks.find(row=>row.id==='freshness').state,'pass')
  assert.equal(checks.checks.find(row=>row.id==='immutability').state,'unknown')
  const trend=await callMcpTool('get_capacity_trend',{repositoryId:id},ctx)
  assert.equal(trend.samples,1)
  assert.equal(trend.projectedUsedBytes,null)
})

test('ONE historical alarm pages and report definitions retain safe metadata',async()=>{
  const ctx=fixture(['one'],path=>path.includes('mode=definition')?
    {template:{id:5,name:'Backup health'},parameters:[{id:1,label:'Period',value:'private'}],sections:[{name:'Summary',data:{token:'private'}}]}:
    path.startsWith('/api/one/alarms') ? {history:{total:22,data:[{status:'Warning'},{status:'Error'}],complete:true}}:{sourceKey:'a'.repeat(64)})
  const alarms=await callMcpTool('list_alarm_history',{page:1,range:'7d'},ctx)
  assert.equal(alarms.items.length,2)
  assert.equal(alarms.nextPage,null)
  const report=await callMcpTool('get_report_definition',{id:'5'},ctx)
  assert.equal(report.parameters.items[0].label,'Period')
  assert.doesNotMatch(JSON.stringify(report),/private/)
})
