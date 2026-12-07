// Open Backup UI v1.4.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const ts=require('typescript')
const fs=require('node:fs')
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true},
}).outputText,file)
const {createPulseBubbleReader}=require('../lib/overview/bubble-rows.ts')
const cutoff='2026-11-28T08:30:00.000Z'
const selection={day:'2026-11-27',mode:'jobs',outcome:'warning',days:1,sources:['vbr','vbm'],
  categories:['vbr-vms'],asOf:{vbr:cutoff,vbm:cutoff},expected:21}
const row=(i,extras={})=>({id:'id-'+i,name:'Workload '+i,source:'vbr',startedAt:'2026-11-27T08:30:00.000Z',
  href:'/vbr/sessions/'+i,outcome:'warning',category:'vbr-vms',...extras})
const batch=(rows,complete=true)=>({rows,asOf:cutoff,available:true,complete,warnings:[]})
const flush=()=>new Promise(resolve=>setImmediate(resolve))
function harness(scope,read) {
  const controller=new AbortController()
  let state
  const request=createPulseBubbleReader(scope,read,controller.signal,(page,value)=>{state={page,...value}})
  return {controller,request,view:()=>state}
}

test('bubble names use the selected source, category, outcome and rolling UTC cutoff; ten names page from a retained cursor',async()=>{
  const all=Array.from({length:21},(_,i)=>row(i))
  const ignored=[
    row(91,{startedAt:'2026-11-27T08:29:59.999Z'}),row(92,{startedAt:'2026-11-28T08:00:00.000Z'}),
    row(93,{outcome:'failed'}),row(94,{category:'vbr-computers'}),row(95,{source:'vbm'}),row(96,{category:undefined}),
  ]
  const reads=[],sources=[]
  async function* read(source,asOf) {
    assert.equal(asOf,cutoff)
    sources.push(source)
    reads.push(0)
    yield batch([...ignored,...all.slice(0,11),all[0]],false)
    reads.push(1)
    return batch([...ignored,...all.slice(0,11),all[0],...all.slice(11)])
  }
  const h=harness(selection,read)
  assert.equal(reads.length,0)
  h.request(0);await flush()
  assert.deepEqual(sources,['vbr'])
  assert.deepEqual(reads,[0])
  assert.deepEqual(h.view().rows.map(r=>r.id),all.slice(0,10).map(r=>r.id))
  assert.equal(h.view().hasNext,true)
  assert.equal(h.view().partial,false)
  h.request(1);await flush()
  assert.deepEqual(h.view().rows.map(r=>r.id),all.slice(10,20).map(r=>r.id))
  assert.equal(h.view().complete,true)
  h.request(2)
  assert.deepEqual(h.view().rows.map(r=>r.id),[all[20].id])
  assert.equal(h.view().hasNext,false)
  h.request(0);await flush()
  assert.deepEqual(reads,[0,1])
  assert.equal(h.view().rows[0].href,all[0].href)
})

test('IaaS with Microsoft 365 keeps untyped Microsoft 365 job rows while excluding datacenter sessions',async()=>{
  const scoped={...selection,categories:[],sourceCategories:{vbr:['vbr-aws-ec2'],vbm:[]},expected:2}
  const h=harness(scoped,async function* (source) {
    if (source==='vbr') return batch([row(1),row(2,{category:'vbr-aws-ec2'})])
    return batch([row(3,{source,category:undefined})])
  })
  h.request(0);await flush()
  assert.deepEqual(h.view().rows.map(r=>r.id).sort(),['id-2','id-3'])
  assert.equal(h.view().complete,true)
})

test('unknown observation, unsupported Microsoft 365 tasks, zero-count marks and unrelated days never fetch names',async()=>{
  for(const scope of [
    {...selection,asOf:{}}, {...selection,day:'2026-11-26'}, {...selection,expected:0},
    {...selection,mode:'objects',sources:['vbm'],categories:[]},
  ]) {
    const h=harness(scope,()=>{throw Error('Unexpected read')})
    h.request(0);await flush()
    assert.equal(h.view().rows.length,0)
    assert.equal(h.view().loading,false)
  }
})

test('a slow source does not delay available names and closing the preview cancels later publications',async()=>{
  let release
  const h=harness({...selection,categories:[],expected:2},async function*(source){
    if(source==='vbr') await new Promise(done=>{release=done})
    return batch([row(1,{source})])
  })
  h.request(0);await flush()
  assert.deepEqual(h.view().rows.map(r=>r.source),['vbm'])
  assert.equal(h.view().loading,true)
  const saved=h.view()
  h.controller.abort()
  release();await flush()
  assert.equal(h.view(),saved)
})

test('revoked access clears previously loaded names, disagreement with a settled count remains visible',async()=>{
  const h=harness(selection,async function*(){
    yield batch(Array.from({length:11},(_,i)=>row(i)),false)
    throw Object.assign(Error('Access denied'),{status:403})
  })
  h.request(0);await flush()
  assert.equal(h.view().rows.length,10)
  h.request(1);await flush()
  h.request(0)
  assert.deepEqual(h.view().rows,[])
  assert.equal(h.view().partial,true)
  assert.equal(h.view().complete,false)
  const mismatch=harness({...selection,expected:2},async function*(){return batch([row(1)])})
  mismatch.request(0);await flush()
  assert.equal(mismatch.view().partial,true)
  const changed=harness(selection,async function*(){return {...batch([row(1)]),asOf:'2026-11-28T20:00:00.000Z'}})
  changed.request(0);await flush()
  assert.deepEqual(changed.view().rows,[])
  assert.equal(changed.view().partial,true)
})

test('preview and drilldown request the same authenticated owner pages and per-source observation',async t=>{
  const Module=require('node:module'),original=Module._load,calls=[]
  const file=require.resolve('../lib/api/protection-history.ts')
  const signal=new AbortController().signal
  const make=source=>async(path,init)=>{
    assert.equal(init.signal,signal)
    const url=new URL(path,'https://test.invalid')
    calls.push([source,url.pathname,Object.fromEntries(url.searchParams)])
    if(source==='vbm')return batch([])
    return {...batch([]),page:{ids:[],next:url.searchParams.get('owner')==='0'?0:null,
      ...(url.searchParams.get('owner')==='0'?{nextOwner:1}:{})}}
  }
  t.mock.method(Module,'_load',function(name,parent,...args){
    if(parent?.filename===file && name==='./veeam-client')return {veeamApi:{requestActivity:make('vbr')}}
    if(parent?.filename===file && name==='./application-request')return {applicationRequest:make('vbm')}
    return original.call(this,name,parent,...args)
  })
  delete require.cache[file];t.after(()=>{delete require.cache[file]})
  const {readProtectionHistoryBatches}=require(file)
  for(const source of ['vbr','vbm']) {
    const pages=readProtectionHistoryBatches(source,'jobs',1,{signal,day:selection.day,asOf:cutoff})
    while(!(await pages.next()).done) {}
  }
  const base={mode:'jobs',days:'1',day:selection.day,asOf:cutoff}
  assert.deepEqual(calls,[
    ['vbr','/api/vbr/activity/protection-history',{...base,offset:'0',owner:'0'}],
    ['vbr','/api/vbr/activity/protection-history',{...base,offset:'0',owner:'1'}],
    ['vbm','/api/vbm/protection-history',base],
  ])
})
