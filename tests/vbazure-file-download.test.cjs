// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,file)
const {prepareArchive,workerAddress}=require('../lib/server/azure-worker-download.ts')
const time='2026-01-05T12:00:00.333Z'
const point='point-1'
const doc={id:'doc',name:'note',type:'.txt',path:'C:/Windows',isLeaf:true,restorePointId:point}
const folder={id:'folder',name:'Logs',type:'',path:'C:/Windows',isLeaf:false,restorePointId:point}
const selection=[{path:'C:\\Windows\\note.txt',type:'File'},{path:'C:\\Windows\\Logs',type:'Folder'}]

function mockWorker(existing=[],entries=[doc,folder]) {
  const calls=[]
  const list=existing.slice()
  return {calls,call:async(action,body)=>{
    calls.push({action,body})
    switch(action) {
      case 'EnabledDownload':return {enabled:true,support:true}
      case 'GetAvailableRestorePoints':return {data:[{id:point,creationDate:'2026-01-05T12:00:00.333990Z'}]}
      case 'GetFileRestoreList':return {total:list.length,data:list.slice(body.skip)}
      case 'GetContent':
        assert.deepEqual(body.location,{path:'C:/Windows',restorePointId:point})
        return {total:entries.length,data:entries.slice(body.skip,body.skip+1)}
      case 'AddFilesToRestoreList':list.push(...body.items);return {success:true}
      case 'DownloadList':return {key:'archive'}
      default:assert.fail(action)
    }
  }}
}

test('ZIP creation submits only the exact chosen file and folder, preserving an unrelated portal cart',async()=>{
  const worker=mockWorker([{...doc,id:'other',path:'C:/Other'},folder])
  assert.equal(await prepareArchive(worker.call,selection,time),'archive')
  assert.deepEqual(worker.calls.find(row=>row.action==='AddFilesToRestoreList').body.items,[doc])
  assert.deepEqual(worker.calls.at(-1),{action:'DownloadList',body:{fileIds:['doc','folder']}})
})

test('ZIP creation fails closed for an ambiguous row, wrong point, incorrect type or missing path',async()=>{
  for(const row of [{...doc,restorePointId:'elsewhere'},{...doc,path:'C:/Other'},{...doc,isLeaf:false},null]){
    const worker=row?mockWorker([],[row,folder]):mockWorker([doc,{...doc,id:'duplicate'}])
    await assert.rejects(prepareArchive(worker.call,selection,time))
    assert.ok(!worker.calls.some(row=>row.action==='DownloadList'))
  }
  const worker=mockWorker()
  await assert.rejects(prepareArchive(worker.call,selection,'2026-01-01T00:00:00Z'))
  await assert.rejects(prepareArchive(worker.call,[],time))
  assert.ok(!worker.calls.some(row=>row.action==='DownloadList'))
})

test('Worker transport requires an HTTPS session URL and a valid appliance certificate thumbprint',()=>{
  const valid={url:'https://worker.example.test/job/?token=example',thumbprint:'AB'.repeat(20)}
  assert.equal(workerAddress(valid).pin,'ab'.repeat(20))
  for(const url of ['http://worker.example.test/job/?token=fake','https://user@worker.example.test/job/?token=fake',
    'https://worker.example.test/other/path/?token=fake','https://worker.example.test/job/']) {
    assert.throws(()=>workerAddress({...valid,url}))
  }
  assert.throws(()=>workerAddress({...valid,thumbprint:''}))
})
