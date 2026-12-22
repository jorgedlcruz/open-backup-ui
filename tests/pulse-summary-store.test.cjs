// Open Backup UI v1.6.0
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true},
}).outputText, file)

const {createPulseSummaryStore} = require('../lib/server/pulse-summary-store.ts')
const {summarizeHistory, summarizeMissed, selectHistoryCategories, selectMissedCategories, freshPulseSeed} = require('../lib/overview/summary.ts')
const {missedSection, inventorySection, historySection} = require('../lib/server/pulse-summary.ts')
const base = Date.parse('2026-11-28T00:00:00Z')
const iso = value => new Date(base + value).toISOString()
const scope = 'a'.repeat(64), other = 'b'.repeat(64)
const inventory = {groups:[],complete:true,iaasConfigured:null}
const counted = {overdue:3,unknown:2,awaitingFirst:1,complete:false,warnings:['Some assignments are unknown.']}

test('pre-cloud VBR aggregates rebuild once while Microsoft 365 and new cloud facets survive a restart',async t=>{
  const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'pulse-cloud-facets-'))
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}))
  const open=()=>createPulseSummaryStore(dir,'key',()=>base+1000)
  const legacyKey=require('node:crypto').createHmac('sha256','key').update(scope).digest('hex')
  const legacy={version:1,entries:[{key:legacyKey,touched:base,snapshot:{inventory:{updatedAt:iso(0),value:inventory},history:{}}}]}
  for(const source of ['vbr','vbm'])await fs.promises.writeFile(path.join(dir,source+'.json'),JSON.stringify(legacy))
  assert.equal((await open().read('vbm',scope)).inventory.updatedAt,iso(0))
  const old=(await open().read('vbr',scope)).inventory
  assert.deepEqual(old,{updatedAt:iso(0),value:inventory,needsRefresh:true})
  assert.equal(freshPulseSeed('inventory',old,base+1000),false)
  assert.equal(freshPulseSeed('inventory',(await open().read('vbm',scope)).inventory,base+1000),true)
  const value={...counted,byCategory:{'vbr-aws-vpc':{overdue:1,awaitingFirst:0,unknown:0}}}
  await open().write('vbr',scope,iso(1),{section:'missed',value})
  assert.deepEqual((await open().read('vbr',scope)).missed.value,value)
  assert.equal((await open().read('vbr',scope)).inventory.needsRefresh,true)
  await open().write('vbr',scope,iso(2),{section:'inventory',value:inventory})
  assert.equal(freshPulseSeed('inventory',(await open().read('vbr',scope)).inventory,base+1000),true)
})

test('adding IaaS detection and session ownership refreshes legacy VBR observations while keeping their prior totals visible',async t=>{
  const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'pulse-registration-'))
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}))
  const open=()=>createPulseSummaryStore(dir,'key',()=>base+1000)
  const key=require('node:crypto').createHmac('sha256','key').update(scope).digest('hex')
  const totals={groups:[],complete:true}
  const old={updatedAt:iso(0),cloudTypes:1,value:totals}
  const historyValue={available:true,complete:true,workloadLinked:true,days:[],warnings:[]}
  const legacy={version:1,entries:[{key,touched:base,snapshot:{inventory:old,missed:{...old,value:counted},history:{'jobs:14':{...old,value:historyValue}}}}]}
  for (const platform of ['vbr','vbm']) await fs.promises.writeFile(path.join(dir,platform+'.json'),JSON.stringify(legacy))
  const saved=await open().read('vbr',scope)
  assert.deepEqual(saved.inventory,{updatedAt:iso(0),value:totals,needsRefresh:true})
  assert.equal(saved.missed.needsRefresh,undefined)
  assert.equal((await open().read('vbm',scope)).inventory.needsRefresh,undefined)
  assert.deepEqual(saved.history['jobs:14'],{updatedAt:iso(0),value:historyValue,needsRefresh:true})
  assert.equal((await open().read('vbm',scope)).history['jobs:14'].needsRefresh,undefined)
  await open().write('vbr',scope,iso(1),{section:'history',key:'jobs:14',value:historyValue})
  assert.equal((await open().read('vbr',scope)).history['jobs:14'].needsRefresh,undefined)
  for(const [index,iaasConfigured] of [true,false,null].entries()) {
    await open().write('vbr',scope,iso(index+1),{section:'inventory',value:{...totals,iaasConfigured}})
    assert.deepEqual((await open().read('vbr',scope)).inventory,{updatedAt:iso(index+1),value:{...totals,iaasConfigured}})
  }
})

test('the queue uses the last definitive result per source and job across unordered attempts', async t => {
  const id = n => 'ba0440d8-170a-4700-9000-' + String(n).padStart(12,'0')
  const session = (source, job, run, outcome, started, finished) => ({
    id:source+':'+id(run), name:'Private job name', startedAt:iso(started), finishedAt:iso(finished),
    source, jobId:id(job), sessionId:id(run), outcome, category:source === 'vbr' ? 'vbr-vms' : undefined,
    href:source === 'vbr' ? '/vbr/sessions/'+id(run) : '/vbm/jobs/'+id(job)+'/sessions?session='+id(run),
  })
  const rows = [
    session('vbr',1,4,'failed',1,9),session('vbr',1,2,'failed',2,3),session('vbr',1,3,'warning',3,4),
    session('vbr',1,1,'success',0,2),session('vbr',1,5,'failed',5,6),session('vbr',1,6,'other',9,10),
    session('vbr',1,7,'success',10,12), // finished after this observation
    session('vbm',1,8,'failed',5,6),session('vbm',1,9,'warning',6,7),
    session('vbm',2,10,'failed',4,5),session('vbm',2,11,'success',7,8),
    {...session('vbr',3,12,'failed',2,3),jobId:undefined},
  ]
  const result = {rows,available:true,complete:true,warnings:[],asOf:iso(11)}
  const history = summarizeHistory(result,'jobs'), {attention} = history
  assert.deepEqual([attention.failed,attention.warning,attention.unlinked,attention.omitted],[1,1,1,0])
  assert.deepEqual(attention.rows.map(row=>[row.source,row.sessionId,row.consecutiveFailures,row.lastSuccessAt]),[
    ['vbr',id(4),2,iso(2)],['vbm',id(9),0,null],
  ])
  assert.deepEqual(summarizeHistory({...result,rows:[...rows].reverse()},'jobs').attention,attention)
  assert.equal(summarizeHistory(result,'objects').attention,undefined)
  const filtered = selectHistoryCategories(history,['vbr-vms']).attention
  assert.deepEqual([filtered.failed,filtered.warning,filtered.rows.length],[1,0,1])

  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(),'pulse-job-attention-'))
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}))
  const open = () => createPulseSummaryStore(dir,'key',()=>base+20)
  const section = historySection('jobs:14',result)
  await open().write('vbr',scope,iso(11),section)
  const disk = await fs.promises.readFile(path.join(dir,'vbr.json'),'utf8')
  for (const sensitive of [id(1),id(4),'Private job name','/vbr/sessions/']) assert.ok(!disk.includes(sensitive))
  assert.deepEqual((await open().read('vbr',scope)).history['jobs:14'].value.attention,JSON.parse(JSON.stringify(attention)))
  assert.deepEqual((await open().read('vbr',other)).history,{})
  assert.deepEqual((await open().read('vbm',scope)).history,{})
  assert.equal(freshPulseSeed('history',{updatedAt:iso(11),value:{...history,attention:undefined}},base+20,'jobs'),false)
  assert.equal(freshPulseSeed('history',{updatedAt:iso(11),value:history},base+20,'jobs'),true)
  const large = summarizeHistory({...result,rows:Array.from({length:25},(_,i)=>session('vbr',i,i+1,'failed',0,i<11?i:0))},'jobs')
  assert.deepEqual([large.attention.failed,large.attention.rows.length,large.attention.omitted],[25,10,15])
  assert.equal(selectHistoryCategories(large,['vbr-vms']).attention.omitted,15)
})

test('four large job queues preserve near-limit inventory, every filtered total and bounded encrypted samples',async t=>{
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(),'pulse-wide-queues-'))
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}))
  const open = () => createPulseSummaryStore(dir,'key',()=>base+1000)
  const children = Array.from({length:240},(_,i)=>({id:String(i),label:'x'.repeat(2000),href:'/vbr/protected-data',count:i}))
  const inventory = {complete:true,groups:[{id:'vbr-vms',platform:'vbr',label:'Virtual machines',count:240,href:'/vbr/protected-data',children}]}
  await open().write('vbr',scope,iso(0),{section:'inventory',value:inventory})
  const categories = ['vbr-vms','vbr-computers','vbr-applications','vbr-unstructured','vbr-entra','vbr-other',undefined]
  const rows = categories.flatMap((category,index)=>Array.from({length:20},(_,i)=>{
    const id = 'ba0440d8-170a-4700-9000-' + String(index*20+i).padStart(12,'0')
    return {id:'vbr:'+id, name:'界'.repeat(180), source:'vbr', jobId:id, sessionId:id, category,
      startedAt:iso(1), outcome:i%2?'failed':'warning', href:'/vbr/sessions/'+id}
  }))
  const section = historySection('jobs:30',{rows,available:true,complete:true,warnings:[],asOf:iso(10)})
  await open().write('vbr',scope,iso(10),section)
  const restored = await open().read('vbr',scope)
  assert.deepEqual(restored.inventory.value,inventory)
  for (const period of [1,7,14,30]) {
    const summary = restored.history['jobs:'+period].value
    assert.deepEqual([summary.attention.failed,summary.attention.warning],[70,70])
    assert.ok(summary.attention.omitted>0)
    assert.equal(summary.attention.rows.length+summary.attention.omitted,140)
    for (const category of categories.filter(Boolean)) {
      const {attention} = selectHistoryCategories(summary,[category])
      assert.deepEqual([attention.failed,attention.warning],[10,10])
      assert.equal(attention.rows.length + attention.omitted,20)
      assert.deepEqual(new Set(attention.rows.map(row=>row.status)),new Set(['failed','warning']))
    }
  }
  const disk = await fs.promises.readFile(path.join(dir,'vbr.json'),'utf8')
  assert.ok(Buffer.byteLength(disk)>512*1024 && Buffer.byteLength(disk)<642*1024)
  assert.ok(!disk.includes('界'))
})

test('fresh saved totals avoid a new scan only for range-compatible evidence and unexpired observations',()=>{
  const now=base+3_600_000
  const missed={updatedAt:iso(1),value:{...counted,byCategory:{}}}
  assert.equal(freshPulseSeed('missed',missed,now),true)
  assert.equal(freshPulseSeed('missed',{...missed,updatedAt:iso(0)},now),false)
  assert.equal(freshPulseSeed('missed',missed,base+30*60_000,undefined,30*60_000),true)
  assert.equal(freshPulseSeed('missed',missed,base+30*60_000+1,undefined,30*60_000),false)
  assert.equal(freshPulseSeed('missed',{...missed,updatedAt:'invalid'},now),false)
  assert.equal(freshPulseSeed('missed',{...missed,value:counted},now),false)
  assert.equal(freshPulseSeed('inventory',{...missed,value:inventory},now),true)
  assert.equal(freshPulseSeed('history',{...missed,value:{days:[]}},now),false)
  assert.equal(freshPulseSeed('history',{...missed,value:{days:[],byCategory:{}}},now),false)
  assert.equal(freshPulseSeed('history',{...missed,value:{days:[],byCategory:{},unclassified:0}},now),true)
  assert.equal(freshPulseSeed('history',{updatedAt:'2026-11-27T23:59:59.000Z',value:{days:[],byCategory:{},unclassified:0}},base),false)
})

test('durable Pulse totals survive restart, stay scoped, and preserve date/mode sections in concurrent writes', async t => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(),'pulse-summary-'))
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}))
  let now = base+10000
  const open = () => createPulseSummaryStore(dir,'test-secret',()=>now)
  const a = open(), b = open()
  const names = Array.from({length:12},(_,i)=>({name:'private-workload-'+i,platform:'vbr',status:'current'}))
  const history = summarizeHistory({available:true,complete:true,warnings:[],rows:[
    {name:'private-job',id:'1',startedAt:'2026-11-28T00:00:00Z',outcome:'success'},
    {name:'private-job',id:'2',startedAt:'2026-11-27T23:59:59Z',outcome:'failed'},
  ]})
  const extraFields = { ...counted, rows:names, secret:'private-account-password' }
  await Promise.all([
    a.write('vbr',scope,iso(0),{section:'history',key:'jobs:14',value:history}),
    b.write('vbr',scope,iso(1),{section:'inventory',value:inventory}),
    a.write('vbr',scope,iso(2),{section:'missed',value:extraFields}),
    b.write('vbm',scope,iso(3),{section:'inventory',value:inventory}),
  ])
  const saved = await open().read('vbr',scope)
  assert.equal(saved.missed.updatedAt,iso(2))
  assert.deepEqual(saved.missed.value,counted)
  assert.deepEqual(saved.history['jobs:14'].value.days.map(d=>[d.day,d.counts.success,d.counts.failed]),[['2026-11-27',0,1],['2026-11-28',1,0]])
  assert.equal(saved.inventory.updatedAt,iso(1))
  assert.equal(saved.history['objects:14'],undefined)
  assert.deepEqual(await open().read('vbr',other),{history:{}})
  assert.equal((await open().read('vbm',scope)).missed,undefined)
  const disk=await fs.promises.readFile(path.join(dir,'vbr.json'),'utf8')
  for(const forbidden of [scope,'private-workload-','private-account-password','private-job']) assert.ok(!disk.includes(forbidden))

  await b.write('vbr',scope,iso(0),{section:'missed',value:{...counted,overdue:0}})
  assert.equal((await a.read('vbr',scope)).missed.value.overdue,3)
  await b.write('vbr',scope,iso(8),{section:'denied'})
  await a.write('vbr',scope,iso(4),{section:'missed',value:counted})
  assert.deepEqual((await open().read('vbr',scope)).history,{})
  assert.equal((await open().read('vbr',scope)).missed,undefined)
  await a.write('vbr',scope,iso(9),{section:'inventory',value:inventory})
  assert.equal((await open().read('vbr',scope)).inventory.updatedAt,iso(9))
  now += 31*86400_000
  assert.deepEqual(await open().read('vbr',scope),{history:{}})
})

test('a partial newer scan leaves the last complete period intact and an equal-time completed scan upgrades partial coverage',async t=>{
  const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'pulse-paged-'))
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}))
  const store=createPulseSummaryStore(dir,'key',()=>base+20_000)
  const history=complete=>({section:'history',key:'jobs:30',value:{
    days:[],byCategory:{},unclassified:0,available:true,complete,warnings:[],
  }})
  await store.write('vbr',scope,iso(0),history(false))
  await store.write('vbr',scope,iso(0),history(true))
  await store.write('vbr',scope,iso(1000),history(false))
  const saved=(await store.read('vbr',scope)).history['jobs:30']
  assert.equal(saved.updatedAt,iso(0))
  assert.equal(saved.value.complete,true)
})

test('aggregate evidence preserves confirmed zero, excludes object details, and rejects unavailable or empty partial reads',()=>{
  assert.deepEqual(summarizeMissed({complete:false,warnings:[],rows:[
    {id:'hidden',status:'overdue',category:'vbr-vms'}, {name:'hidden',status:'awaiting-first',category:'vbr-vms'},
    {status:'unknown',category:'vbr-entra'}, {status:'current',category:'vbr-computers'},
  ]}),{overdue:1,awaitingFirst:1,unknown:1,complete:false,warnings:[],
    byCategory:{'vbr-vms':{overdue:1,awaitingFirst:1,unknown:0},'vbr-entra':{overdue:0,awaitingFirst:0,unknown:1}}})
  assert.throws(()=>inventorySection({groups:[],complete:false}))
  assert.throws(()=>inventorySection({groups:[],complete:true,previousInventoryAt:iso(0)}))
  assert.throws(()=>missedSection({rows:[],complete:false,warnings:[]}))
  assert.throws(()=>historySection('jobs:14',{rows:[],available:false,complete:false,warnings:[]}))
  assert.deepEqual(inventorySection(inventory).value,inventory)
  assert.equal(missedSection({rows:[],complete:true,warnings:[]}).value.overdue,0)
  assert.deepEqual(historySection('jobs:14',{rows:[],available:true,complete:true,warnings:[]}).value.days,[])
})

test('transient failures preserve the last successful totals; denied access clears the saved source', async t=>{
  const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'pulse-denied-'))
  const original=process.cwd(), file=require.resolve('../lib/server/pulse-summary.ts')
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}))
  delete require.cache[file]
  let live
  try { process.chdir(dir); live=require(file) } finally { process.chdir(original) }
  const reader=async()=>({})
  const observed=await live.refreshPulseSummary('vbr',scope,reader,async()=>inventorySection(inventory))
  const reused=await live.refreshPulseSummary('vbr',scope,reader,async()=>assert.fail('Fresh managed totals must not contact VBR'),'inventory')
  assert.equal(reused.updatedAt,observed.updatedAt)
  await assert.rejects(live.refreshPulseSummary('vbr',scope,reader,async()=>{throw Error('Disconnected')}),/Disconnected/)
  assert.deepEqual((await live.readSavedPulse('vbr',scope)).inventory.value,inventory)
  const denied=Object.assign(Error('Permission denied'),{status:403})
  await assert.rejects(live.refreshPulseSummary('vbr',scope,async()=>{throw denied},async checked=>{
    try { await checked() } catch { /* The source adapter can normalize this as a partial result. */ }
    return inventorySection({groups:[],complete:false})
  }),error=>error===denied)
  assert.equal((await live.readSavedPulse('vbr',scope)).inventory,undefined)
})

test('VB365 persists each workload observation with its original timestamp and only its aggregate counts',async t=>{
  const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'pulse-workload-counts-'))
  const original=process.cwd(), file=require.resolve('../lib/server/pulse-summary.ts')
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}))
  delete require.cache[file]
  let live
  try { process.chdir(dir); live=require(file) } finally { process.chdir(original) }
  const now=Date.now(), scanAt=ms=>new Date(now+ms).toISOString()
  const read=async()=>({})
  const observation=(overdue,asOf)=>({
    asOf,complete:true,warnings:[],rows:Array.from({length:overdue},(_,i)=>({id:'hidden-'+i,category:'vbm-User',status:'overdue'})),
  })
  for (const detail of [observation(7,scanAt(-60000)),observation(4,scanAt(-1000))]) {
    assert.equal(await live.observeVbmWorkloads(scope,read,async()=>detail),detail)
    const saved=(await live.readSavedPulse('vbm',scope)).missed
    assert.equal(saved.updatedAt,detail.asOf)
    assert.equal(saved.value.overdue,detail.rows.length)
    assert.doesNotMatch(JSON.stringify(saved),/hidden-/)
  }
  const partial={...observation(0,scanAt(-500)),complete:false}
  await assert.rejects(live.observeVbmWorkloads(scope,read,async()=>partial),/Recovery point evidence is unavailable/)
  assert.equal((await live.readSavedPulse('vbm',scope)).missed.value.overdue,4)
  const denied=Object.assign(Error('Access denied'),{status:403})
  await assert.rejects(live.observeVbmWorkloads(scope,async()=>{throw denied},async checked=>{
    try { await checked('/v8/Jobs') } catch { /* Some source adapters convert this to partial coverage. */ }
    return partial
  }),error=>error===denied)
  assert.equal((await live.readSavedPulse('vbm',scope)).missed,undefined)
})

test('one complete scan warms each smaller range and persists independent scoped category totals', async t => {
  const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'pulse-ranges-'))
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}))
  const now = new Date('2026-11-28T12:00:00.000Z'), observed = now.toISOString()
  const store = createPulseSummaryStore(dir,'key',()=>now.getTime())
  const rows = [
    {startedAt:'2026-11-01T00:12:00Z',category:'vbr-computers',outcome:'warning'},
    {startedAt:'2026-11-17T00:12:00Z',category:'vbr-vms',outcome:'success'},
    {startedAt:'2026-11-25T23:59:59Z',category:'vbr-vms',outcome:'other'},
    {startedAt:'2026-11-27T11:59:59Z',category:'vbr-vms',outcome:'other'},
    {startedAt:'2026-11-27T12:00:00Z',category:'vbr-vms',outcome:'success'},
    {startedAt:'2026-11-28T00:12:00Z',outcome:'failed'},
  ]
  const result = {rows,complete:true,available:true,warnings:[],asOf:observed}
  const full = historySection('jobs:30',result)
  assert.deepEqual(Object.keys(full.ranges),['1','7','14'])
  assert.deepEqual(historySection('jobs:30',{...result,complete:false}).ranges,{})
  const newer = new Date(now.getTime()+1000).toISOString()
  await store.write('vbr',scope,newer,{section:'history',key:'jobs:7',value:summarizeHistory({...result,rows:[]})})
  await store.write('vbr',scope,observed,full)
  const snapshot = await store.read('vbr',scope)
  assert.equal(snapshot.history['jobs:7'].updatedAt,newer)
  assert.deepEqual(snapshot.history['jobs:7'].value.days,[])
  assert.equal(snapshot.history['jobs:14'].value.days.length,4)
  assert.equal(snapshot.history['jobs:30'].value.days.length,5)
  const short=snapshot.history['jobs:1'].value
  assert.deepEqual(short.days.map(({day,counts})=>[day,counts.success,counts.failed]),[['2026-11-27',1,0],['2026-11-28',0,1]])
  assert.equal(short.unclassified,1)
  const filtered=selectHistoryCategories(short,['vbr-vms','vbr-vms','vbr-computers'])
  assert.equal(filtered.days.length,1)
  assert.equal(filtered.days[0].counts.success,1)
  assert.equal(filtered.complete,false)
  assert.equal(filtered.available,true)
  assert.equal(selectHistoryCategories(short,['vbr-entra']).available,false)
  assert.deepEqual(selectHistoryCategories(short,[]),short)
  assert.equal(selectHistoryCategories({days:[],available:true,complete:true,warnings:[]},['vbr-vms']),undefined)
  assert.equal(selectMissedCategories(counted,['vbr-vms']),undefined)
  assert.equal(selectMissedCategories({...counted,byCategory:{'vbr-vms':counted}},['vbr-vms','vbr-vms']).overdue,3)
  assert.equal(selectMissedCategories({...counted,byCategory:{}},['vbr-vms']).overdue,0)
})

test('same-source account switches remount Pulse and read the new principal’s saved cache only',async t=>{
  const Module = require('node:module'), originalLoad=Module._load
  const resolver=require.resolve('../lib/server/pulse-sources.ts')
  const source={id:'same-appliance',platform:'vbr',protocol:'https',host:'backup.example',port:9419,username:'first',password:'sample-a'}
  let session={expiresAt:Date.now()/1000+3600,accessToken:'sample-bearer'}
  const jar={get:name=>name==='veeam_source_id'?{value:source.id}:undefined}
  const observed=[]
  const dependencies={
    'next/headers':{cookies:async()=>jar},
    // Each call below simulates a new request.
    react:{cache:fn=>fn},
    './config-store':{configStore:{getAll:()=>[source],getById:()=>source}},
    './token-manager':{tokenManager:{peek:()=>session}},
    './encryption':{ENCRYPTION_KEY:'unit-test-key'},
    './pulse-summary':{readSavedPulse:async(platform,scope)=>{observed.push([platform,scope]);return {history:{}}}},
  }
  t.mock.method(Module,'_load',function(name,parent,...args) {
    if (parent?.filename===resolver && Object.hasOwn(dependencies,name)) return dependencies[name]
    return originalLoad.call(this,name,parent,...args)
  })
  delete require.cache[resolver]
  t.after(()=>{delete require.cache[resolver]})
  const pulse=require(resolver)
  const first=(await pulse.pulseSources()).vbr
  const azure={id:'azure-a',url:'https://azure.example',username:'reader'}
  assert.deepEqual(await pulse.searchSources(),await pulse.pulseSources())
  const search=await pulse.searchSources(azure)
  assert.equal(search.vbr,first)
  assert.match(search.vbazure,/^[a-zA-Z0-9_-]{43}$/)
  assert.doesNotMatch(JSON.stringify(search),/azure-a|azure\.example|reader/)
  for(const change of [{id:'azure-b'},{url:'https://replacement.example'},{username:'other'}]){
    assert.notEqual((await pulse.searchSources({...azure,...change})).vbazure,search.vbazure)
  }
  await pulse.readInitialPulseSnapshots()
  assert.match(first,/^[a-zA-Z0-9_-]{43}$/)
  session={...session,accessToken:'rolled-over-token'}
  assert.equal((await pulse.pulseSources()).vbr,first)
  source.username='second';source.password='sample-b'
  const next=(await pulse.pulseSources()).vbr
  await pulse.readInitialPulseSnapshots()
  assert.notEqual(next,first)
  assert.notEqual(observed[0][1],observed[1][1])
  assert.ok(!JSON.stringify([first,next]).includes(source.id))
  session=null
  const unresolved=(await pulse.pulseSources()).vbr
  assert.notEqual((await pulse.pulseSources()).vbr,unresolved)
  await pulse.readInitialPulseSnapshots()
  assert.equal(observed.length,2,'unverified renders must wait for the authenticated API')
})

test('production Connect and SSR bundles share valid sessions, in-flight refresh, and invalidation',async t=>{
  const Module=require('node:module'), originalLoad=Module._load
  const manager=require.resolve('../lib/server/token-manager.ts')
  const source={platform:'vbr',protocol:'https',host:'vbr.test',port:9419,id:'test-source',username:'operator',password:'unit-only'}
  t.mock.method(Module,'_load',function(name,parent,...args) {
    if (parent?.filename===manager && name==='./config-store') return {configStore:{getById:id=>id===source.id?{...source}:null}}
    return originalLoad.call(this,name,parent,...args)
  })
  const oldMode=process.env.NODE_ENV
  process.env.NODE_ENV='production'
  t.after(()=>{if(oldMode===undefined) delete process.env.NODE_ENV;else process.env.NODE_ENV=oldMode;delete require.cache[manager]})
  const freshBundle=()=>{delete require.cache[manager];return require(manager).tokenManager}
  const connect=freshBundle(), ssr=freshBundle()
  t.after(()=>connect.forget(source.id))
  const inflight=[]
  t.mock.method(global,'fetch',()=>new Promise(resolve=>inflight.push(token=>resolve(Response.json({access_token:token,expires_in:600})))))
  connect.remember(source.id,'connected',600)
  assert.equal(ssr.peek(source.id)?.accessToken,'connected')
  assert.equal(await ssr.getToken(source.id),'connected')
  assert.equal(inflight.length,0,'SSR must not make another login')
  source.username='another-operator'
  assert.equal(ssr.peek(source.id),null,'a changed principal cannot use a token remembered before the change')
  const stale=connect.refreshToken(source.id), shared=ssr.getToken(source.id)
  assert.equal(inflight.length,1)
  ssr.forget(source.id)
  const newer=ssr.getToken(source.id)
  inflight[0]('forgotten')
  assert.equal(await stale,null)
  assert.equal(await shared,null)
  assert.equal(connect.peek(source.id),null)
  const joined=connect.getToken(source.id)
  assert.equal(inflight.length,2)
  inflight[1]('fresh')
  assert.equal(await joined,'fresh')
  assert.equal(await newer,'fresh')
  const superseded=ssr.refreshToken(source.id)
  connect.remember(source.id,'reconnected',600)
  inflight[2]('superseded')
  assert.equal(await superseded,null)
  assert.equal(ssr.peek(source.id)?.accessToken,'reconnected')
  ssr.forget(source.id)
  assert.equal(connect.peek(source.id),null)
})
