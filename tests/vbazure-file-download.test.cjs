// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,file)
const {prepareArchive,workerAddress,workerPage}=require('../lib/server/azure-worker-download.ts')
const time='2026-01-05T12:00:00.333Z'
const point='point-1'
const doc={id:'doc',name:'note',type:'.txt',path:'C:/Windows',isLeaf:true,restorePointId:point}
const folder={id:'folder',name:'Logs',type:'',path:'C:/Windows',isLeaf:false,restorePointId:point}
const selection=[{path:'C:\\Windows\\note.txt',type:'File'},{path:'C:\\Windows\\Logs',type:'Folder'}]

function mockWorker(existing=[],entries=[doc,folder],parent='C:/Windows') {
  const calls=[]
  const list=existing.slice()
  return {calls,call:async(action,body)=>{
    calls.push({action,body})
    switch(action) {
      case 'EnabledDownload':return {enabled:true,support:true}
      case 'GetAvailableRestorePoints':return {data:[{id:point,creationDate:'2026-01-05T12:00:00.333990Z'}]}
      case 'GetFileRestoreList':return {total:list.length,data:list.slice(body.skip)}
      case 'GetContent':
        assert.deepEqual(body.location,{path:parent,restorePointId:point})
        return {total:entries.length,data:entries.slice(body.skip,body.skip+1)}
      case 'AddFilesToRestoreList':list.push(...body.items);return {success:true}
      case 'DownloadList':return {key:'archive'}
      default:assert.fail(action)
    }
  }}
}

test('Download-only pages use the session point, preserve drive names and expose only file metadata',async()=>{
  const volumes=['C:','Volume0','/'].map(name=>({...folder,path:'',name}))
  for(const volume of volumes) {
    const worker=mockWorker([],[volume],null)
    const page=await workerPage(worker.call,time,'',0,100)
    assert.deepEqual(page.items.map(row=>row.path),[volume.name==='/' ? '/' : volume.name+'\\'])
    assert.deepEqual(worker.calls.map(c=>c.action),['GetAvailableRestorePoints','GetContent'])
  }
  const worker=mockWorker([],[folder,{...doc,size:0,lastModified:time,owner:'private'}])
  const first=await workerPage(worker.call,time,'C:\\Windows',0,1)
  assert.equal(first.hasMore,true)
  assert.equal(first.items[0].path,'C:\\Windows\\Logs')
  const last=await workerPage(worker.call,time,'C:\\Windows',1,1)
  assert.deepEqual(last,{items:[{name:'note.txt',path:'C:\\Windows\\note.txt',type:'File',size:0,modified:time}],
    offset:1,total:2,limit:1,hasMore:false})
  assert.deepEqual(worker.calls.at(-1).body,{location:{path:'C:/Windows',restorePointId:point},count:1,skip:1})
})

test('Linux download-only browsing and ZIP staging use the same absolute paths at every depth',async()=>{
  for(const [path,entry] of [['/',{...folder,path:'/',name:'etc'}],['/etc',{...doc,path:'/etc',name:'issue',type:'.net'}]]) {
    const worker=mockWorker([],[entry],path)
    const {items}=await workerPage(worker.call,time,path,0,100)
    assert.equal(items[0].path,path==='/'?'/etc':'/etc/issue.net')
    assert.equal(await prepareArchive(worker.call,items,time),'archive')
    assert.deepEqual(worker.calls.at(-1).body.fileIds,[entry.id])
  }
})

test('Download-only browsing rejects point changes, sibling paths, traversal, and invalid pages',async()=>{
  for(const change of [{path:'C:/Other'},{restorePointId:'wrong'},{name:'../escape'},{name:'..',type:''},{type:'/file'},{isLeaf:null}]) {
    await assert.rejects(workerPage(mockWorker([],[{...doc,...change}]).call,time,'C:\\Windows',0,100))
  }
  const worker=mockWorker()
  await assert.rejects(workerPage(worker.call,undefined,'C:\\Windows',0,100))
  assert.ok(!worker.calls.some(c=>c.action==='GetContent'))
  for(const data of [[],[doc,doc]]) {
    const call=async action=>action==='GetContent'?{data,total:1}:worker.call(action)
    await assert.rejects(workerPage(call,time,'C:\\Windows',0,1))
  }
})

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
