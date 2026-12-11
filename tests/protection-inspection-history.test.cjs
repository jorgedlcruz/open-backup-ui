// Open Backup UI v1.5.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), ts = require('typescript'), { z } = require('zod')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file)
const { readInspectionHistory } = require('../lib/protection-inspection/history')
const { TopologyRequestError } = require('../lib/topology/load')
const schema = z.object({ id: z.string(), creationTime: z.string() })
const path = '/api/v1/sessions?orderColumn=CreationTime&orderAsc=false&createdAfterFilter=2026-11-01&createdBeforeFilter=2026-11-30'
const signal = () => new AbortController().signal
function endpoint(count, mutate) {
  const rows = Array.from({length: count}, (_,i) => ({id:'r'+i, creationTime:new Date(Date.UTC(2026,10,29) - i*1000).toISOString()}))
  const offsets = [], state = { active:0, peak:0 }
  async function read(request) {
    const params = new URL(request, 'http://vbr.invalid').searchParams
    assert.equal(params.get('createdAfterFilter'),'2026-11-01')
    const skip = Number(params.get('skip')), limit = Number(params.get('limit'))
    offsets.push(skip)
    state.peak = Math.max(state.peak, ++state.active)
    await new Promise(resolve => setImmediate(resolve))
    state.active--
    const data=rows.slice(skip,skip+limit), response={data,pagination:{total:rows.length,limit,skip,count:data.length}}
    return mutate ? mutate(response,skip) : response
  }
  return {read, offsets, state, rows}
}

test('large session and task histories read no more than three pages concurrently and preserve newest-first ordering',async()=>{
  for (const collection of ['sessions','taskSessions']) {
    const source = endpoint(27)
    const result = await readInspectionHistory(source.read,path.replace('sessions?',collection+'?'),schema,signal(),60,4)
    assert.equal(source.state.peak,3)
    assert.deepEqual(source.offsets,[0,4,8,12,16,20,24])
    assert.equal(result.complete,true)
    assert.deepEqual(result.data,source.rows)
  }
})

test('a later unavailable page in 30-day history retains verified records, while a denied read never returns cached permissions',async()=>{
  const source=endpoint(46,(page,skip)=>{
    if (skip===10) throw new TopologyRequestError('Unavailable',502)
    return page
  })
  const partial=await readInspectionHistory(source.read,path,schema,signal(),60,5)
  assert.equal(partial.available,true)
  assert.equal(partial.complete,false)
  assert.ok(partial.data.length>=5)
  assert.ok(partial.data.some(row=>row.id==='r0'))
  assert.ok(!partial.data.some(row=>row.id==='r10'))
  for (const status of [401,403]) {
    const denied=endpoint(35,(page,skip)=>{if(skip===10)throw new TopologyRequestError('Denied',status);return page})
    await assert.rejects(readInspectionHistory(denied.read,path,schema,signal(),60,5),{status})
  }
})

test('changed totals, wrong offsets, duplicate IDs and disordered pages cannot certify complete history',async()=>{
  for (const issue of ['total','skip','duplicate','sort']) {
    const source=endpoint(25,(page,skip)=>{
      if(skip===10){
        if(issue==='total') page.pagination.total++
        if(issue==='skip') page.pagination.skip=0
        if(issue==='duplicate') page.data[0]={...page.data[0],id:'r0'}
        if(issue==='sort') page.data.reverse()
      }
      return page
    })
    const result=await readInspectionHistory(source.read,path,schema,signal(),60,5)
    assert.equal(result.complete,false,issue)
    assert.equal(new Set(result.data.map(row=>row.id)).size,result.data.length)
    if(issue==='total') assert.deepEqual(result.data,source.rows.slice(0,5))
  }
})

test('sources without cursor metadata use serial paging and reuse the first fetch',async()=>{
  const source=endpoint(13,page=>({data:page.data}))
  const result=await readInspectionHistory(source.read,path,schema,signal(),60,5)
  assert.equal(source.state.peak,1)
  assert.deepEqual(source.offsets,[0,5,10])
  assert.deepEqual(result.data,source.rows)
  assert.equal(result.complete,true)
})

test('an explicit abort propagates, and reaching the record limit retains bounded partial history',async()=>{
  const controller=new AbortController()
  const aborted=endpoint(30,(page,skip)=>{if(skip===5)controller.abort(); return page})
  await assert.rejects(readInspectionHistory(aborted.read,path,schema,controller.signal,60,5),{name:'AbortError'})
  const source=endpoint(30)
  const partial=await readInspectionHistory(source.read,path,schema,signal(),12,5)
  assert.equal(partial.data.length,12)
  assert.equal(partial.complete,false)
  assert.deepEqual(source.offsets,[0,5,10])
})
