// Open Backup UI v1.5.0
const fs=require('node:fs'), ts=require('typescript')
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true},
}).outputText,file)
const test=require('node:test'), assert=require('node:assert/strict')
const {buildDeploymentInsights,modelScenario,proxyWindowActivity}=require('../lib/deployment-insights/model.ts')
const {observeTask,proxyNames}=require('../lib/deployment-insights/task-observations.ts')
const {compareStageLoad,parseStageLoad}=require('../lib/deployment-insights/stage-load.ts')
const {scheduledStarts}=require('../lib/deployment-insights/schedule.ts')
const {bottleneckJobs,deploymentHref,deploymentParentHref}=require('../lib/deployment-insights/bottlenecks.ts')
const from='2026-12-01T00:00:00Z', asOf='2026-12-08T00:00:00Z'
const job=(id='a')=>({id,name:id,type:'VSphereBackup',platform:'VMware',isDisabled:false,nextRun:'2026-12-08T12:00:00Z',
  schedule:{runAutomatically:true,daily:{isEnabled:true,localTime:'12:00',dailyKind:'Everyday'}},
  explicitVMs:[{id:'vm-1',host:'vc',name:'VM',diskCount:5}],selectionComplete:true,proxyIds:[]})
const session=(id='r',jobId='a',day=2,hour=12)=>({id,jobId,name:jobId,startedAt:`2026-12-0${day}T${hour}:00:00Z`,endedAt:`2026-12-0${day}T${hour}:30:00Z`,
  result:'Success',state:'Stopped',rate:'100 MB/s',bottleneck:null,processedBytes:18e9})
const task=(id,sessionId,lines=[],rate='20 MB/s')=>({id,sessionId,jobId:'a',startedAt:'2026-12-02T12:00:00Z',endedAt:'2026-12-02T12:30:00Z',rate,bottleneck:null,
  records:lines.map(title=>({title,description:'',startTime:'2026-12-02T12:01:00Z',updateTime:'2026-12-02T12:05:00Z'}))})
const proxy=(id='p')=>({id,name:id,type:'ViProxy',online:true,disabled:false,maxTasks:2,configuredTransport:'DirectAccess'})
const evidence=()=>({from,asOf,sourceName:'VBR',scheduleTimeZone:'UTC',jobs:[job()],sessions:[session()],proxies:[proxy()],taskLogs:[],
  coverage:{jobsComplete:true,sessionsComplete:true,proxiesComplete:true,inspectedTasks:0,eligibleTasks:0},warnings:[]})

test('deployment filters recompute metrics, schedules, stages, and eligible capacity while retaining the job picker',()=>{
  const {deploymentView}=require('../lib/deployment-insights/presentation.ts')
  const {deploymentScope, deploymentScopeQuery}=require('../lib/deployment-insights/scope.ts')
  const e=evidence();e.snapshotVersion='one'
  e.jobs=[{...job('a'),proxyIds:['p']},{...job('b'),proxyIds:['q']},{...job('nas'),type:'FileBackup'}]
  e.sessions=[{...session('old','a',2),bottleneck:'Network'},{...session('now','a',7),bottleneck:'Proxy'},
    {...session('older','b',5),bottleneck:'Target'},{...session('nas','nas',7),bottleneck:'Target'},
    {...session('removed','legacy',7),sessionType:'AgentBackup'}]
  e.proxies.push({...proxy('q'),maxTasks:4})
  const view=(q,previous=null)=>deploymentView(e,'source',previous,deploymentScope(new URLSearchParams(q)))
  const all=view(''), types=view('days=3&workload=vmware'), focused=view('days=1&job=a&workload=vmware')
  assert.equal(all.model.totals.runs,5)
  assert.equal(types.model.totals.runs,2)
  assert.equal(types.model.totals.peakConcurrentJobs,1)
  assert.equal(types.model.totals.vms,1);assert.equal(types.model.totals.disks,5)
  assert.equal(focused.model.totals.slots,2)
  assert.deepEqual(focused.model.proxies.map(p=>p.id),['p'])
  assert.deepEqual(focused.model.calendar.actual.map(r=>r.sessionId),['now'])
  assert.equal(focused.model.calendar.scheduled.length,1)
  assert.equal(focused.model.jobs.length,1)
  assert.equal(focused.model.bottlenecks.find(s=>s.stage==='Proxy').runs,1)
  assert.equal(focused.model.from,'2026-12-07T00:00:00.000Z')
  assert.deepEqual(focused.model.selectionJobs.map(j=>j.id),['a','b','legacy','nas'])
  assert.deepEqual(view('workload=agent').model.calendar.actual.map(s=>s.sessionId),['removed'])
  assert.deepEqual(view('workload=file&job=a').model.calendar.actual,[])
  assert.equal(deploymentScopeQuery(deploymentScope(new URLSearchParams('workload=all&days=7'))),'')
  assert.notEqual(focused.version,all.version)
  assert.equal(view('job=a&days=1&workload=vmware',focused.version).model,undefined)
  assert.equal(view('job=a&days=1&workload=vmware',all.version).model,focused.model)
  e.snapshotVersion='two'
  assert.notEqual(view('job=a&days=1&workload=vmware',focused.version).model,focused.model)
})

test('session load preserves missing stages and zeros, weights each reporting session once, and keeps primary frequency separate',()=>{
  const e=evidence()
  e.jobs=[job(),{...job('pc'),type:'WindowsAgentBackup'}]
  e.sessions=[
    {...session('one'),bottleneck:'Network'}, {...session('two'),bottleneck:'Source'},
    {...session('three','pc'),bottleneck:'Source'}, {...session('four','pc'),bottleneck:null},
  ]
  e.taskLogs=[
    task('vm-1','one',['Busy: Source 0% > Proxy 100% > Network 40% > Target 6%']),
    task('vm-2','one',['Busy: Source 40% > Proxy 60% > Network 20% > Target 4%']),
    task('vm-3','two',['Load: Source 70% > Target 0%']),
    {...task('agent','three',['Busy: Source 0% > Network 0% > Target 0%']),jobId:'pc'},
    {...task('wrong-owner','three',['Busy: Source 100% > Proxy 70%']),jobId:'a'},
  ]
  const {calendar}=buildDeploymentInsights(e)
  assert.deepEqual(calendar.actual.find(r=>r.sessionId==='one').stageLoad,{Source:20,Proxy:80,Network:30,Target:5})
  const totals=compareStageLoad(calendar.actual), row=stage=>totals.stages.find(s=>s.stage===stage)
  assert.deepEqual([totals.classified,totals.measured.length],[3,3])
  assert.equal(row('Source').mean,30);assert.equal(row('Source').primary,2);assert.equal(row('Source').share,100*2/3)
  assert.deepEqual([row('Proxy').mean,row('Proxy').measured,row('Proxy').share],[80,1,0])
  assert.deepEqual([row('Network').mean,row('Network').measured],[15,2])
  const agent=compareStageLoad(calendar.actual.filter(r=>r.jobId==='pc'))
  assert.equal(agent.stages.find(s=>s.stage==='Source').mean,0)
  assert.equal(agent.stages.some(s=>s.stage==='Proxy'),false)
  // With only a primary stage, the share is still available. There is no measured busy percentage.
  assert.deepEqual(compareStageLoad([{stage:'Target'}]).stages,[{stage:'Target',mean:null,measured:0,primary:1,share:100}])
  assert.deepEqual(compareStageLoad([]).stages,[])
  assert.deepEqual(parseStageLoad('Load: Source 2.5% > Network 0%'),{Source:2.5,Network:0})
  for(const invalid of ['Load: Source 101%','Load: Source 10% > Source 5%','Busy: Source unknown','Source 100%'])assert.equal(parseStageLoad(invalid),null)
})

test('stage drilldowns reconcile to the diagram for every workload and job and retain exact session identity',()=>{
  const e=evidence()
  e.jobs=[{...job(),name:'Production'},{...job('b'),name:'Production'},{...job('nas'),type:'FileBackup',name:'Production'}]
  e.sessions=[{...session('native'),bottleneck:'Proxy'},{...session('native'),bottleneck:'Proxy'},session('sampled','b',3),
    session('ambiguous'),{...session('file','nas'),bottleneck:'Proxy'},session('unknown'),{...session('old'),startedAt:'2026-11-01T10:00Z',bottleneck:'Proxy'}]
  const taskStage=(id,parent,stage,jobId='a')=>({...task(id,parent,['Primary bottleneck: '+stage]),jobId})
  e.taskLogs=[taskStage('native-task','native','Target'),taskStage('a1','ambiguous','Source'),taskStage('a2','ambiguous','Network'),
    taskStage('b1','sampled','Proxy','b'),taskStage('b2','sampled','Proxy','b')]
  const model=buildDeploymentInsights(e), filters={stage:'Proxy',workload:'vmware',job:'',status:'',query:''}
  const groups=bottleneckJobs(model.calendar.actual,filters)
  assert.deepEqual(groups.map(row=>[row.id,row.runs.map(run=>run.sessionId)]),[['a',['native']],['b',['sampled']]])
  for(const path of model.paths) for(const row of path.bottlenecks) {
    const matches=bottleneckJobs(model.calendar.actual,{...filters,workload:path.path,stage:row.stage})
    assert.equal(matches.reduce((sum,group)=>sum+group.runs.length,0),row.runs)
  }
  for(const job of model.jobs) for(const row of job.bottlenecks) {
    const matches=bottleneckJobs(model.calendar.actual,{...filters,workload:job.path,job:job.id,stage:row.stage})
    assert.equal(matches[0]?.runs.length ?? 0,row.runs)
  }
  assert.equal(bottleneckJobs(model.calendar.actual,{...filters,status:'Failed'}).length,0)
  assert.deepEqual(bottleneckJobs(model.calendar.actual,{...filters,query:'sampled'}).map(row=>row.id),['b'])
  const scope={workload:'vmware',job:'a/&?=',days:'3',source:'source-identity'}
  const target=new URL(deploymentHref({...scope,stage:'Proxy'}),'https://example.invalid')
  assert.equal(target.pathname,'/vbr/lens/deployment/bottlenecks')
  assert.deepEqual(Object.fromEntries(target.searchParams),{...scope,stage:'Proxy'})
  assert.equal(deploymentParentHref(target.searchParams),deploymentHref(scope))
})
test('deduplicates stable VM/disk scopes and counts only available VMware slots',()=>{
  const e=evidence()
  e.jobs.push(job('b'))
  e.proxies.push({...proxy('disabled'),disabled:true},{...proxy('offline'),online:false},{...proxy('h'),type:'HvProxy'},
    {...proxy('unknown'),online:null})
  e.jobs[1].proxyIds=['offline','h']
  const m=buildDeploymentInsights(e)
  assert.equal(m.totals.vms,1);assert.equal(m.totals.disks,5);assert.equal(m.totals.slots,2)
  assert.equal(m.totals.slotsComplete,false);assert.equal(m.jobs.find(j=>j.id==='b').slotsComplete,false)
  e.jobs[0].explicitVMs[0].host=''
  assert.equal(buildDeploymentInsights(e).totals.vmCountComplete,false)
})
test('session rows use only observed VMware proxy/transport pairs and native session rates across their own scoped tasks',()=>{
  const e=evidence()
  e.sessions=[{...session('s1'),bottleneck:'Proxy',rate:'38.5 MB'}, {...session('s2'),bottleneck:'Proxy',rate:null}]
  e.proxies=[{...proxy('unrelated'),configuredTransport:'DirectAccess'}]
  e.taskLogs=[task('a1','s1',[
    'Using backup proxy p1 for disk Hard disk 1 [hotadd]','Using backup proxy p1 for disk Hard disk 1 [hotadd]',
    'Using backup proxy p1 for disk Hard disk 2 [nbdssl]','Using backup proxy p2 for disk Hard disk 3 [hotadd]',
    'Failed using backup proxy p9 for disk Hard disk 3 [san]','Using guest interaction proxy p3 (Same subnet)',
  ]),task('a2','s1',['Primary bottleneck: Proxy','Transport mode used: SAN']),task('a3','s2',['Using backup proxy p4 for disk Hard disk 1']),
    {...task('foreign','s2',['Using backup proxy p5 for disk Hard disk 1 [san]']),jobId:'wrong'}]
  const model=buildDeploymentInsights(e), bySession=new Map(model.calendar.actual.map(row=>[row.sessionId,row]))
  assert.deepEqual(bySession.get('s1').performance,{rate:38_500_000,inspected:2,transfers:[
    {proxy:null,mode:'SAN'},{proxy:'p1',mode:'HotAdd'},{proxy:'p1',mode:'NBD'},{proxy:'p2',mode:'HotAdd'}]})
  assert.deepEqual(bySession.get('s2').performance,{rate:null,inspected:1,transfers:[{proxy:'p4',mode:null}]})
  const filters={stage:'Proxy',workload:'vmware',job:'',status:'',query:'p2 HotAdd'}
  assert.deepEqual(bottleneckJobs(model.calendar.actual,filters)[0].runs.map(row=>row.sessionId),['s1'])
})
test('current daily weekday rules honor named timezone transitions and omit ambiguous/nonexistent wall time',()=>{
  const j=job();j.schedule.daily.localTime='01:30'
  const range=['2026-03-27T00:00:00Z','2026-04-01T00:00:00Z'].map(Date.parse)
  const starts=scheduledStarts(j,...range,'Europe/London').map(ms=>new Date(ms).toISOString())
  assert.deepEqual(starts.map(s=>s.slice(8,16)),['27T01:30','28T01:30','30T00:30','31T00:30'])
  j.schedule.afterThisJob={isEnabled:true}
  assert.equal(scheduledStarts(j,...range,'Europe/London'),null)
})
test('periods and monthly runs honor anchor and calendar; restricted windows stay unprojected',()=>{
  const j=job();j.schedule={runAutomatically:true,periodically:{isEnabled:true,periodicallyKind:'Hours',frequency:6}}
  assert.equal(scheduledStarts(j,Date.parse(from),Date.parse(asOf)).length,28)
  j.schedule.periodically.backupWindow={days:[{hours:'0,1,0'}]}
  assert.equal(scheduledStarts(j,Date.parse(from),Date.parse(asOf)),null)
  j.schedule={runAutomatically:true,monthly:{isEnabled:true,months:['December'],dayNumberInMonth:'First',dayOfWeek:'Tuesday',localTime:'08:30'}}
  assert.deepEqual(scheduledStarts(j,Date.parse(from),Date.parse(asOf),'UTC'),[Date.parse('2026-12-01T08:30Z')])
})
test('logs separate generic waits, VM serialization, proxy contention, configured modes and actual disk transport',()=>{
  const t=task('t','r',['Waiting for completion of other tasks (VM is backup server - not a parallel task)',
    'Required backup infrastructure resources have been assigned','Using guest interaction proxy p (Same subnet)','Transport mode: SAN'])
  const names=proxyNames([proxy()])
  let observed=observeTask(t,names)
  assert.equal(observed.proxyWait,false);assert.equal(observed.infrastructureWait,false);assert.equal(observed.modes.size,0)
  observed=observeTask(task('t','r',['Waiting for backup infrastructure resources availability']),names)
  assert.equal(observed.infrastructureWait,true);assert.equal(observed.proxyWait,false)
  observed=observeTask(task('t','r',['Resource not ready: VMware backup proxy','Using backup proxy p for disk Hard disk 1 [hotadd]',
    'Hard disk 1 (60 GB) 1 GB read at 30 MB/s','Busy: Source 3% > Proxy 85% > Network 1% > Target 3%','Primary bottleneck: Proxy']),names)
  assert.equal(observed.proxyWait,true);assert.deepEqual([...observed.modes],['HotAdd'])
  assert.equal(observed.busy.Proxy,85);assert.deepEqual([...observed.stages],['Proxy'])
  assert.deepEqual(observed.modeRates.get('HotAdd'),[3e7]);assert.equal(observed.intervals.length,1)
})
test('processing-rate fallback is explicit and never pooled with native rates; clipped/incomplete runs have no duration',()=>{
  const e=evidence();e.jobs.push(job('b'));e.sessions.push({...session('2','b'),rate:'N/A'},
    {...session('3'),endedAt:null,state:'Working',rate:'500 MB/s'},
    {...session('4'),startedAt:'2026-11-30T23:59:59Z'})
  const m=buildDeploymentInsights(e)
  assert.equal(m.totals.runs,3);assert.equal(m.totals.rate.median,100e6);assert.equal(m.totals.rate.count,1)
  assert.equal(m.jobs.find(j=>j.id==='b').rateBasis,'effective')
  assert.equal(m.jobs.find(j=>j.id==='b').rate.median,10e6)
  assert.equal(m.jobs.find(j=>j.id==='a').durations.count,1)
})
test('timed disk events are attributed to the exact named proxy and duplicate title/description do not inflate slot use',()=>{
  const e=evidence()
  const t=task('t','r',['Using backup proxy p for disk Hard disk 1 [hotadd]','Hard disk 1 (60 GB)'])
  t.records[1].status='Succeeded';t.records[1].description='100 MB read at 25 MB/s'
  e.taskLogs=[t]
  let m=buildDeploymentInsights(e)
  assert.equal(m.proxyActivity[0].peakObservedSlots,1);assert.equal(m.transports.find(s=>s.mode==='HotAdd').rate.median,25e6)
  e.proxies.push({...proxy('conflict'),name:'p'})
  m=buildDeploymentInsights(e)
  assert(m.proxyActivity.every(proxy=>proxy.peakObservedSlots===null))
})
test('calendar proxy evidence clips half-open intervals, unions repeated disk observations and honors the selected job',()=>{
  const e=evidence()
  const when=time=>'2026-12-02T12:'+time+':00Z', ms=time=>Date.parse(when(time))
  const data=(id,jobId,begin,end)=>{
    const t=task(id,'s'+id,['Using backup proxy p for disk Hard disk 1 [hotadd]','Hard disk 1 (60 GB)'])
    Object.assign(t.records[1],{status:'Succeeded',startTime:when(begin),updateTime:when(end)})
    t.records.push({...t.records[1]})
    return {...t,jobId}
  }
  e.jobs.push(job('b'));e.proxies.push(proxy('offline'))
  e.sessions=[session('sa','a'),session('sb','b')]
  e.taskLogs=[data('a','a','01','05'),data('b','b','04','08')]
  const m=buildDeploymentInsights(e)
  assert.equal(m.timedDisks.length,2)
  assert.deepEqual(m.timedDisks.map(d=>d.ranges.length),[1,1])
  const read=(start,end,jobId)=>proxyWindowActivity(m,ms(start),ms(end),jobId)
  assert.deepEqual(read('03','07')[0],{id:'p',name:'p',slots:2,peakObservedSlots:2,sampledDisks:2,sampledTasks:2})
  assert.equal(read('03','07','a')[0].peakObservedSlots,1)
  assert.equal(read('00','01')[0].peakObservedSlots,null)
  assert.equal(read('05','08','a')[0].peakObservedSlots,null)
  assert.equal(read('05','08')[0].peakObservedSlots,1)
  assert.equal(read('08','09')[0].sampledTasks,0)
  assert.equal(read('03','07')[1].peakObservedSlots,null)
})
test('disk waves use eligible slots, not hosts, and assess only an observed or explicitly assumed transport rate',()=>{
  const e=evidence();e.sessions.push(session('s2','a',3),session('s3','a',4))
  e.taskLogs.push(task('a','r',['Using backup proxy p for disk Hard disk 1 [nbd]']),
    task('b','s2',['Using backup proxy p for disk Hard disk 1 [san]'],'60 MB/s'))
  let m=buildDeploymentInsights(e), options={extraSlots:2,transport:'SAN',baselineTransport:'NBD'}
  assert.deepEqual(modelScenario(m,'a',options).slots,{current:2,proposed:4,disks:5,currentWaves:3,proposedWaves:2})
  assert.equal(modelScenario(m,'a',options).transport,null)
  assert.equal(modelScenario(m,'a',{...options,assumedBytesPerSecond:10e6}).transport.relativeTransferTime,2)
  e.taskLogs.push(task('c','s3',['Using backup proxy p for disk Hard disk 1 [san]'],'40 MB/s'))
  m=buildDeploymentInsights(e)
  assert.equal(modelScenario(m,'a',options).transport.relativeTransferTime,.4)
  assert.equal(m.proxyActivity[0].peakObservedSlots,null)
  e.jobs[0].explicitVMs[0].diskCount=null
  assert.equal(modelScenario(buildDeploymentInsights(e),'a',options).slots,null)
})
test('stagger recommendation needs repeated alignment, observed waits and a quieter peer window; disjoint proxy pools do not compete',()=>{
  const e=evidence();e.jobs.push(job('b'));e.sessions=[];e.taskLogs=[]
  for(let d=2;d<=6;d++){
    e.sessions.push(session('a'+d,'a',d),session('b'+d,'b',d))
    e.taskLogs.push(task('t'+d,'a'+d,['Resource not ready: backup proxy']))
  }
  let m=buildDeploymentInsights(e),move=m.recommendations.find(r=>r.kind==='reschedule')
  assert.equal(move.jobId,'a');assert.equal(move.overlapBeforeMinutes,30);assert.equal(move.overlapAfterMinutes,0)
  assert.equal(m.totals.peakConcurrentJobs,2)
  const {deploymentView}=require('../lib/deployment-insights/presentation.ts')
  const filtered=deploymentView({...e,snapshotVersion:'overlap'},'source',null,{days:7,workload:'vmware',job:'a'}).model
  assert.deepEqual(filtered.recommendations.find(r=>r.kind==='reschedule'),move)
  assert.equal(filtered.totals.peakConcurrentJobs,1)
  e.jobs[0].proxyIds=['p'];e.jobs[1].proxyIds=['q']
  m=buildDeploymentInsights(e)
  assert.equal(m.recommendations.some(r=>r.kind==='reschedule'),false)
})
test('sized capacity recommendation requires repeated distinct proxy queue runs and both complete inventories',()=>{
  const e=evidence()
  e.sessions.push(session('r2','a',3))
  for (const id of ['r','r2']) e.taskLogs.push(task(id,id,['Resource not ready: backup proxy']))
  const suggestion=()=>buildDeploymentInsights(e).recommendations.find(r=>r.kind==='proxy')
  assert.deepEqual(suggestion().capacity,{additionalSlots:1,disks:5,fromWaves:3,toWaves:2})
  e.jobs[0].selectionComplete=false
  assert.equal(suggestion().capacity,undefined)
  e.jobs[0].selectionComplete=true
  e.taskLogs[1].sessionId='r'
  assert.equal(suggestion().capacity,undefined)
})

test('native job type assigns the data path and prevents VMware assumptions for agents, unstructured data, Entra and copy jobs',()=>{
  const cases={
    VSphereBackup:'vmware',VSphereReplica:'vmware',CloudDirectorBackup:'vmware',HyperVBackup:'hyperv',
    WindowsAgentBackup:'agent',LinuxAgentBackupWorkstationPolicy:'agent',FileBackup:'file',ObjectStorageBackup:'objectStorage',
    EntraIDTenantBackup:'entraTenant',EntraIDAuditLogBackup:'entraLogs',EntraIDTenantBackupCopy:'entraCopy',
    FileBackupCopy:'fileCopy',BackupCopy:'backupCopy',VSphereBackupCopy:'backupCopy',FuturePlugin:'other',
  }
  const e=evidence()
  e.jobs=Object.keys(cases).map(type=>({...job(type),type,name:'VMware and Entra',platform:null,
    explicitVMs:[],selectionComplete:false}))
  e.sessions=[];e.taskLogs=[]
  for(const {id} of e.jobs) {
    e.sessions.push({...session(id,id),bottleneck:'Target'})
    e.taskLogs.push({...task('log-'+id,id,['Using backup proxy p for disk Hard disk 1 [hotadd]','Hard disk 1 (1 GB) 1 GB read at 25 MB/s']),jobId:id})
  }
  const m=buildDeploymentInsights(e)
  for(const j of m.jobs){
    assert.equal(j.path,cases[j.type])
    assert.equal(j.bottlenecks.find(s=>s.stage==='Target').runs,1)
    const scenario=modelScenario(m,j.id,{extraSlots:4,assumedSlots:2,assumedDisks:8,transport:'SAN',assumedBytesPerSecond:100e6})
    if(j.path==='vmware') assert.ok(scenario.slots && scenario.transport)
    else {
      assert.deepEqual(scenario,{slots:null,transport:null})
      assert.equal(j.eligibleSlots,null);assert.equal(j.observedDisks,0)
      assert.equal(j.transports.reduce((sum,t)=>sum+t.tasks,0),0)
    }
  }
  assert.equal(m.transports.find(t=>t.mode==='HotAdd').tasks,3)
  assert.equal(m.timedDisks.length,3)
})

test('per-path performance weights measured runs, preserves native stages and keeps non-VM jobs out of VM completeness',()=>{
  const e=evidence()
  e.jobs.push(...['f','g','agent'].map(id=>({...job(id),type:id==='agent' ? 'WindowsAgentBackup' : 'FileBackup',platform:null,
    explicitVMs:[],selectionComplete:false})))
  e.sessions.push(...[1,2,3,4].map((i)=>({...session('f'+i,i===4 ? 'g':'f',i+1),
    rate:i===4 ? '1000 MB/s' : '10 MB/s',bottleneck:i===4 ? 'Target':'Source'})),
    {...session('agent','agent'),bottleneck:'Network',rate:null})
  e.taskLogs.push({...task('file-task','f1',['Resource not ready: file backup proxy','Busy: Source 20% > Proxy 70% > Network 30% > Target 40%']),jobId:'f'})
  const m=buildDeploymentInsights(e),file=m.paths.find(p=>p.path==='file'),agent=m.paths.find(p=>p.path==='agent')
  assert.equal(file.jobs,2);assert.equal(file.runs,4);assert.equal(file.rate.median,10e6)
  assert.equal(file.sampledTasks,1);assert.equal(file.proxyWaitTasks,1)
  assert.equal(file.stageBusy.find(s=>s.stage==='Proxy').busy.median,70)
  assert.equal(file.bottlenecks.find(s=>s.stage==='Source').runs,3)
  assert.equal(agent.sampledTasks,0);assert.equal(agent.bottlenecks.find(s=>s.stage==='Network').runs,1)
  assert.equal(agent.rateBasis,'effective')
  assert.equal(m.totals.vmCountComplete,true);assert.equal(m.totals.diskCountComplete,true)
  assert.equal(m.recommendations.find(r=>r.kind==='source').path,'file')
  assert.equal(m.recommendations.find(r=>r.kind==='proxy').capacity,undefined)
})

test('overlapping non-VMware jobs do not support a VMware schedule move',()=>{
  const e=evidence(); e.jobs.push({...job('f'),type:'FileBackup'}); e.sessions=[];e.taskLogs=[]
  for(let d=2;d<=6;d++){
    e.sessions.push(session('a'+d,'a',d),session('f'+d,'f',d))
    e.taskLogs.push(task('t'+d,'a'+d,['Resource not ready: VMware backup proxy']))
  }
  const m=buildDeploymentInsights(e)
  assert.equal(m.totals.peakConcurrentJobs,2)
  assert.equal(m.recommendations.some(r=>r.kind==='reschedule'),false)
})

test('history-only owners use an unambiguous native session type and never infer a role from a job name',()=>{
  const e=evidence()
  e.sessions=[
    {...session('a','old-copy'),sessionType:'BackupCopyJob',name:'VMware backup'},
    {...session('b','old-agent'),sessionType:'AgentBackup'},
    {...session('c','policy'),sessionType:'PlatformBackupJob',name:'File backup'},
    {...session('d','mixed'),sessionType:'UnstructuredDataBackupCopy'},
    {...session('e','mixed'),sessionType:'BackupJob'},
  ]
  const m=buildDeploymentInsights(e),byId=Object.fromEntries(m.jobs.map(j=>[j.id,j.path]))
  assert.deepEqual([byId['old-copy'],byId['old-agent'],byId.policy,byId.mixed],['backupCopy','agent','other','other'])
  assert.deepEqual(m.paths.map(p=>p.path),['vmware','agent','backupCopy','other'])
})
