// Open Backup UI v1.5.0
const fs=require('node:fs'),ts=require('typescript'),assert=require('node:assert/strict'),{test}=require('node:test')
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
const {originalVmPermissions,scopedVmDetails,recoverableVmKeys,verifyScopedStart,startScopedVm,startVmInput}=require('../lib/recovery/scoped-vm.ts')
const id=n=>'10000000-0000-4000-a000-'+String(n).padStart(12,'0'),client='urn:veeam:oauth:client:app-fixture'
const instant='StartViVMInstantRecovery',whole='StartEntireVmRestore'
const token=perms=>'test.'+Buffer.from(JSON.stringify({client_id:client,exp:Date.now()/1000+300,permissions:perms})).toString('base64url')+'.fixture'
const perms=originalVmPermissions(token(['20805','101','100']),client)
const vm={id:id(1),backupId:id(2),platformName:'VMware',type:'VM',name:'Scoped VM'}
const point={id:id(3),backupId:vm.backupId,platformName:'VMware',type:'Increment',creationTime:new Date().toISOString(),allowedOperations:[instant]}
const draft=startVmInput.parse({objectId:vm.id,backupId:vm.backupId,pointId:point.id,requestId:id(4),reason:'Test',sessionKey:'a'.repeat(64),operation:instant})
function native(overrides={}){
  const calls=[]
  async function send(url,options){
    calls.push({url,options})
    if(url==='/api/v1/backupObjects/'+vm.id)return vm
    if(url.startsWith('/api/v1/backupObjects/'+vm.id+'/restorePoints?'))return {data:overrides.points??[point],pagination:{skip:0,total:overrides.points?.length??1}}
    if(url==='/api/v1/restorePoints/'+point.id)return overrides.exact??point
    if(options?.method==='POST')return {id:id(5),state:'Starting'}
    throw Error('Unexpected native call')
  }
  return {calls,send}
}
test('VBR 13.2 original-placement permission and an account-bound grant are both required',async()=>{
  assert.deepEqual(originalVmPermissions(token(['12','13']),client),[])
  assert.deepEqual(originalVmPermissions(token(['101']),client),[])
  assert.deepEqual(originalVmPermissions(token(['101','20805']),'another client'),[])
  assert.deepEqual(originalVmPermissions('opaque',client),[])
  const fake=native()
  assert.deepEqual(await recoverableVmKeys(fake.send,[vm],[]),[])
  await assert.rejects(verifyScopedStart(fake.send,draft,[]),{status:403})
  assert.equal(fake.calls.length,0)
})
test('per-VM point operations intersect with the token and membership before a native start',async()=>{
  const f=native(),detail=await scopedVmDetails(f.send,vm.id,vm.backupId,perms)
  assert.deepEqual(detail.points[0].operations,[instant])
  await assert.rejects(verifyScopedStart(f.send,{...draft,operation:whole},perms),{status:403})
  await assert.rejects(verifyScopedStart(f.send,{...draft,backupId:id(9)},perms),{status:404})
  await assert.rejects(verifyScopedStart(f.send,{...draft,pointId:id(9)},perms),{status:403})
  const withDangerousPoint=native({points:[{...point,malwareStatus:'Infected'}]})
  await assert.rejects(verifyScopedStart(withDangerousPoint.send,draft,perms),{status:403})
  const revoked=native({exact:{...point,allowedOperations:[]}})
  await assert.rejects(verifyScopedStart(revoked.send,draft,perms),{status:403})
  assert(!f.calls.some(c=>c.options?.mutation))
  await verifyScopedStart(f.send,draft,perms)
  const result=await startScopedVm(f.send,draft)
  assert.equal(result.sessionId,id(5))
  const action=f.calls.at(-1)
  assert.equal(action.url,'/api/v1/restore/instantRecovery/vSphere/vm')
  assert.deepEqual(action.options.body,{type:'OriginalLocation',restorePointId:point.id,reason:'Test',powerUp:false,overwrite:false,nicsEnabled:false,vmTagsRestoreEnabled:true})
  assert.equal(startVmInput.safeParse({...draft,overwrite:true}).success,false)
})
