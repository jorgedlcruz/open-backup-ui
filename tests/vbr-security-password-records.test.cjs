// Open Backup UI v1.5.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),ts=require('typescript')
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,filename)
const {applyPassword,passwordAction,reviewPasswords}=require('../lib/security-compliance/passwords')
const uid=n=>'db198098-77a8-4307-b7dd-'+String(n).padStart(12,'0')
const sourceKey='a'.repeat(64), scope=sourceKey+'/principal', rev='1.3-rev3'
function fixture(type='PasswordsRotation'){
  const check={id:uid(7),type,status:'Violation',bestPractice:type}
  const records={
    credentials:[{id:uid(1),type:'Standard',username:'operator'},{id:uid(2),type:'Linux',username:'ssh',authenticationType:'SshKey'},
      {id:uid(3),type:'Standard',username:'appliance',isDefaultAppliance:true},{id:uid(4),type:'ManagedService',username:'service'}],
    encryptionPasswords:[{id:uid(5),hint:'fixture key',isImported:false,modificationTime:'2021-12-31T11:00:00Z'},
      {id:uid(6),hint:'imported',isImported:true}],
  }
  async function read(path){
    const [rest,query]=path.split('?'),[collection,id]=rest.split('/').slice(-2)
    if (!query) return records[collection]?.find(row=>row.id===id)
    const data=id==='bestPractices'?[check]:records[id]
    assert.ok(Array.isArray(data))
    return {data,pagination:{skip:0,total:data.length}}
  }
  const review=()=>reviewPasswords(read,rev,check.id,scope)
  async function action(kind='encryption',recordId=uid(5)){
    return {id:check.id,sourceKey,kind,recordId,ticket:(await review()).ticket,confirmed:true,password:require('node:crypto').randomUUID()}
  }
  return {check,records,read,review,action}
}
test('only eligible saved account and encryption records are presented; aggregate checks stay scoped',async()=>{
  const f=fixture()
  const r=await f.review()
  assert.deepEqual(r.choices.map(x=>x.id).sort(),[uid(1),uid(5)])
  assert.deepEqual(Object.keys(r.choices[0]).sort(),['id','kind','modified','name'])
  assert.deepEqual((await fixture('EncryptionPasswordsComplexityRules').review()).choices.map(x=>x.id),[uid(5)])
  await assert.rejects(fixture('FirewallEnabled').review(),{status:409})
  f.check.status='OK'
  await assert.rejects(f.review(),{status:409})
})
test('a change preserves the existing hint, consumes the reviewed record, and invalidates overlapping reviews',async()=>{
  const f=fixture(),a=await f.action(),other=await f.action()
  const calls=[]
  const send=async(path,payload)=>{calls.push(path);assert.deepEqual(payload,{password:a.password,hint:'fixture key'})}
  await applyPassword(f.read,rev,a,scope,send)
  assert.deepEqual(calls,['/api/v1/encryptionPasswords/'+uid(5)+'/changepassword'])
  await assert.rejects(applyPassword(f.read,rev,a,scope,send),{status:409})
  await assert.rejects(applyPassword(f.read,rev,other,scope,send),{status:409})
  assert.equal(calls.length,1)
})
test('an unconfirmed outcome cannot be replayed, target drift or a changed principal cannot write',async()=>{
  const f=fixture(),a=await f.action('credential',uid(1))
  const fail=()=>assert.fail('unexpected write')
  await assert.rejects(applyPassword(f.read,rev,a,scope+'2',fail),{status:409})
  await assert.rejects(applyPassword(f.read,rev,{...a,recordId:uid(4)},scope,fail),{status:409})
  f.records.credentials[0].username='another account'
  await assert.rejects(applyPassword(f.read,rev,a,scope,fail),{status:409})
  const fresh=await f.action('credential',uid(1))
  await assert.rejects(applyPassword(f.read,rev,fresh,scope,async(path,body)=>{
    assert.equal(path,'/api/v1/credentials/'+uid(1)+'/changepassword')
    assert.deepEqual(body,{password:fresh.password});throw Error('connection closed')
  }),/connection closed/)
  await assert.rejects(applyPassword(f.read,rev,fresh,scope,fail),{status:409})
  assert.equal(passwordAction.safeParse({...fresh,confirmed:false}).success,false)
  assert.equal(passwordAction.safeParse({...fresh,url:'test.invalid'}).success,false)
})
