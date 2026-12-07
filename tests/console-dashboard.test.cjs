// Open Backup UI v1.4.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const ts=require('typescript')
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,file)
const {readConsoleDashboard,consoleInventory}=require('../lib/vbr-console/dashboard.ts')
const {TopologyRequestError}=require('../lib/topology/load.ts')

const id=i=>'b0000000-0000-0000-0000-'+String(i).padStart(12,'0')
const now=new Date('2026-12-06T12:00:00Z')
const session={id:id(3),name:'Protected VM backup',jobId:id(2),sessionType:'BackupJob',creationTime:'2026-12-06T09:00:00Z',state:'Stopped',result:{result:'Success'}}
const object={id:id(1),name:'VM A',jobId:id(2),backupId:id(4),platformName:'VMware',type:'VirtualMachine',restorePointsCount:1}
function fixture({objects=[object],sessions=[session],tasks=[],parents={},denied={}}={}) {
  return async path=>{
    const url=new URL(path,'https://vbr.invalid')
    const name=url.pathname.split('/').pop()
    if(denied[name])throw new TopologyRequestError('Source denied this read.',denied[name])
    if(parents[name])return parents[name]
    const collections={backupObjects:objects,backups:[],jobs:[],sessions,taskSessions:tasks}
    assert(Object.hasOwn(collections,name),'unexpected source read')
    const data=collections[name]
    return {data,pagination:{total:data.length,skip:0,count:data.length,limit:200}}
  }
}
test('each dashboard and workload list uses only the supplied VBR reader',async()=>{
  assert.equal((await consoleInventory(fixture())).rows[0].backupId,id(4))
  const first=await readConsoleDashboard(fixture(),7,'jobs',now)
  assert.equal(first.inventory.groups[0].count,1)
  assert.equal(first.history.rows[0].sessionId,id(3))
  assert.match(first.history.rows[0].href,/^\/overview\/history\?/)
  const second=await readConsoleDashboard(fixture({objects:[]}),7,'jobs',now)
  assert.deepEqual(second.history.rows,[])
  assert.deepEqual(second.inventory.groups,[])
})
test('a role with inventory and no session permission still sees its workload counts',async()=>{
  const result=await readConsoleDashboard(fixture({denied:{sessions:403}}),14,'jobs',now)
  assert.equal(result.history.available,false)
  assert.equal(result.inventory.groups[0].count,1)
  await assert.rejects(readConsoleDashboard(fixture({denied:{sessions:401}}),14,'jobs',now),e=>e.status===401)
})
test('a task belonging to a run that started before the window retains its authorized workload type',async()=>{
  const oldParent={...session,creationTime:'2026-12-01T00:00:00Z'}
  const task={...session,id:id(5),sessionId:id(3),type:'Backup'}
  const result=await readConsoleDashboard(fixture({sessions:[],parents:{[id(3)]:oldParent},tasks:[task]}),1,'objects',now)
  assert.equal(result.history.rows.length,1)
  assert.equal(result.history.rows[0].category,'vbr-vms')
  assert.equal(result.history.rows[0].sessionId,id(3))
})
