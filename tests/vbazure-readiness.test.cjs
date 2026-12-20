// Open Backup UI v1.6.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {randomUUID}=require('node:crypto')
const ts=require('typescript')
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText,file)
const {collectAzureInventory}=require('../lib/vbazure/collect.ts')
const {readinessRows,targetHours}=require('../lib/vbazure/readiness.ts')
const {hrefFor}=require('../lib/vbazure/links.ts')
const asOf='2026-12-01T13:10:00.000Z'
const ago=h=>new Date(Date.parse(asOf)-h*3600000).toISOString()
const point={id:randomUUID(),at:ago(24),source:'virtualMachines',status:'retained',kind:'Backup',corrupted:false}
const retained={count:1,corrupted:0,latest:point}
function row(latest,other={},complete=true,limit=24) {
  const item={id:'virtualMachines:abc',name:'VM',pointsComplete:complete,retained:{...retained,latest,...other}}
  return readinessRows({asOf,objects:[item]},limit)[0]
}

test('The selected point age is inclusive, UTC, and independent of policy status or the local clock',()=>{
  assert.equal(targetHours('4'),4)
  assert.equal(targetHours('720'),720)
  for(const invalid of [null,'0','-1','unknown','Infinity','721']) assert.equal(targetHours(invalid),24)
  assert.equal(row(point).finding,'ready')
  assert.equal(row({...point,at:ago(24.001)}).finding,'stale')
  assert.equal(row(point,{},true,12).finding,'stale')
  assert.equal(row({...point,at:ago(-1)}).finding,'unknown')
  assert.equal(row({...point,at:'invalid'}).finding,'unknown')
  assert.equal(row({...point,id:'invalid'}).finding,'unknown')
  assert.equal(row({...point,id:'invalid'}).point,undefined)
  assert.equal(row(point).ageMs,86400000)
})

test('Missing, damaged and partial histories are distinct even when a point was returned',()=>{
  assert.equal(row(undefined,{count:0}).finding,'missing')
  assert.equal(row(undefined,{count:0,corrupted:3}).finding,'corrupted')
  assert.equal(row(undefined,{count:0},false).finding,'unknown')
  assert.equal(row(point,{},false).finding,'unknown')
  assert.equal(row(undefined,{count:1}).finding,'unknown')
  assert.equal(row(point,{corrupted:2}).finding,'ready')
})

test('Archive retrieval, expiry, excluded OS disks and continuous recovery follow the restore workflow',()=>{
  const archive={...point,kind:'Archive',tier:'Archive'}
  assert.equal(row(archive).finding,'archive')
  assert.equal(row({...archive,retrieval:'Retrieving'}).reason,'Retrieval in progress')
  assert.equal(row({...archive,retrieval:'Retrieved',retrievedUntil:asOf}).finding,'archive')
  assert.equal(row({...archive,retrieval:'Retrieved',retrievedUntil:ago(-1)}).finding,'ready')
  assert.equal(row({...point,hasOsDisk:false}).finding,'limited')
  assert.equal(row({...point,source:'cosmosDb/continuous',kind:'Continuous'}).finding,'limited')
  assert.equal(row({...point,source:'fileShares'}).finding,'ready')
})

async function inventory(points) {
  const calls=[]
  const read=async (path,query)=>{
    if (path==='/api/v10/policy/vnet') return {}
    if (path.startsWith('/api/v10/restorePoints/')) calls.push(path)
    const results=path==='/api/v10/protectedItem/virtualMachines' ? [{id:'abc',name:'Web'},{id:'def',name:'Web'}]
      : path==='/api/v10/restorePoints/virtualMachines' ? points : []
    return {offset:query?.Offset??0,totalCount:results.length,results}
  }
  const data=await collectAzureInventory(read,{days:7})
  assert.deepEqual(calls,['/api/v10/restorePoints/virtualMachines'])
  return {...data,asOf}
}

test('One retained-chain scan finds an older direct fallback across the Atlas cutoff and preserves a precise link',async()=>{
  const raw=(hours,extra)=>({id:randomUUID(),pointInTime:ago(hours),resourceHashId:'abc',...extra})
  const fallback=raw(35*24)
  const newest=raw(1,{accessTier:'Archive'})
  const points=[newest,raw(2,{state:'Corrupted'}),raw(12,{hasOsDisk:false}),fallback,raw(40*24)]
  for (const feed of [points,[...points].reverse()]) {
    const data=await inventory(feed)
    const [empty,stale]=readinessRows(data,24)
    assert.equal(empty.id,'virtualMachines:def')
    assert.equal(empty.finding,'missing')
    assert.equal(stale.finding,'stale')
    assert.equal(stale.item.retained.latest.id,newest.id)
    assert.equal(stale.item.retained.corrupted,1)
    assert.equal(stale.point.id,fallback.id)
    assert.equal(hrefFor('objects',{object:stale.id,point:stale.point.id}),'/vbazure/objects/virtualMachines%3Aabc?point='+fallback.id)
  }
})

test('Conflicting duplicate flags withhold a positive assessment and ordinary points are never duplicated',async()=>{
  const raw={id:randomUUID(),resourceHashId:'abc',pointInTime:ago(3)}
  const normal=await inventory([raw,raw])
  assert.equal(normal.objects[0].retained.direct,undefined)
  assert.equal(normal.objects[0].retained.count,1)
  assert.equal(readinessRows(normal,24).find(r=>r.id==='virtualMachines:abc').finding,'ready')
  const conflict=await inventory([raw,{...raw,isCorrupted:true}])
  assert.equal(readinessRows(conflict,24).find(r=>r.id==='virtualMachines:abc').finding,'unknown')
})
