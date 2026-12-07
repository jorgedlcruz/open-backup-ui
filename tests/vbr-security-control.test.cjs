// Open Backup UI v1.4.0
const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),ts=require('typescript')
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,filename)
const {reviewControl,prepareControl,controlAction,controlReceipt}=require('../lib/security-compliance/control')
const {fixMethod}=require('../lib/security-compliance/control-review')
const id=n=>'11111111-1111-4111-8111-'+String(n).padStart(12,'0')
const rev='1.3-rev3',base={id:id(1),confirmed:true,expectedStatus:'Violation',sourceKey:'a'.repeat(64)}
const fixtures=()=>({
  trust:{mode:'TrustAll',trustedHostCount:3,future:'keep'},mfa:{mfaEnabled:false},
  proxies:['Network','Auto','VirtualAppliance'].map((transportMode,i)=>({id:id(2+i),type:'ViProxy',name:'test-'+i,description:'keep',
    server:{hostId:id(20),transportMode,hostToProxyEncryption:false,failoverToNetwork:true,maxTaskCount:7},future:true})),
  hosts:[{id:id(7),type:'LinuxHost',name:'host',credentialsStorageType:'Permanent',credentialsId:id(9),sshSettings:{portRangeStart:1234}},
    {id:id(8),name:'single',type:'LinuxHost',credentialsStorageType:'SingleUse'}],
  accounts:[{id:id(9),type:'Linux',authenticationType:'Password',username:'old'},{id:id(10),type:'Linux',authenticationType:'SshKey',username:'key',secret:'hidden'}],
})
function harness(type) {
  const f=fixtures(),calls=[],check={id:id(1),type,bestPractice:'Finding',status:'Violation'}
  const read=async (url,revision)=>{
    calls.push(url)
    const {pathname,searchParams}=new URL(url,'https://example.invalid')
    if(pathname.endsWith('bestPractices'))return revision===rev ? {data:[check]} : {items:[check]}
    if(pathname.endsWith('/security/settings'))return f.mfa
    if(pathname.endsWith('/hostAuthentication'))return f.trust
    if(pathname.endsWith('/credentials'))return {data:f.accounts}
    const entities=pathname.includes('proxies')?f.proxies:f.hosts
    if(searchParams.has('limit'))return {data:entities}
    return entities.find(row=>pathname.endsWith('/'+row.id))
  }
  const review=()=>reviewControl(read,rev,base.id)
  const apply=(t,extra={})=>prepareControl(read,rev,{...base,version:t.version,targetId:t.id,...extra})
  return {f,read,check,review,apply,calls}
}
test('global controls change only the reviewed setting and respect API revision and analyzer status',async()=>{
  const h=harness('ManualLinuxHostAuthentication')
  assert.equal(fixMethod(h.check,'1.3-rev1'),'manual')
  assert.equal(fixMethod(h.check,rev),'inline')
  const [target]=(await h.review()).targets
  assert.deepEqual((await h.apply(target)).body,{mode:'TrustSpecified',future:'keep'})
  h.f.trust.mode='TrustSpecified'
  await assert.rejects(h.apply(target),e=>e.status===409)
  const m=harness('MfaEnabledInBackupConsole')
  assert.equal(fixMethod(m.check,'1.3-rev0'),'manual')
  const [t]=(await m.review()).targets
  assert.deepEqual((await m.apply(t)).body,{mfaEnabled:true})
  m.check.status='OK'
  assert.equal(fixMethod(m.check,rev),null)
  await assert.rejects(m.apply(t),e=>e.status===409)
})
test('only explicit Network mode is offered, scoped to one proxy and fresh settings',async()=>{
  const h=harness('ViProxyTrafficEncrypted')
  const plan=await h.review()
  assert.equal(plan.targets.length,1)
  const target=plan.targets[0],p=h.f.proxies[0],op=await h.apply(target)
  assert.equal(op.path,'/api/v1/backupInfrastructure/proxies/'+p.id)
  assert.deepEqual(op.body,{...p,server:{...p.server,hostToProxyEncryption:true}})
  await assert.rejects(h.apply(target,{targetId:id(3)}),e=>e.status===409)
  p.server.maxTaskCount++
  await assert.rejects(h.apply(target),e=>e.status===409)
})
test('only permanent password hosts can switch to a current saved key, preserving all other settings',async()=>{
  const h=harness('LinuxServersUsingSSHKeys')
  const p=await h.review()
  assert.deepEqual(p.keys,[{id:id(10),name:'key'}])
  assert.equal(p.targets.length,1)
  const [target]=p.targets
  await assert.rejects(h.apply(target,{keyId:id(9)}),e=>e.status===400)
  const op=await h.apply(target,{keyId:id(10)})
  assert.deepEqual(op.body,{...h.f.hosts[0],credentialsId:id(10)})
  h.f.accounts.pop()
  assert.equal((await h.review()).keys.length,0)
  await assert.rejects(h.apply(target,{keyId:id(10)}),e=>e.status===400)
  h.f.hosts[0].credentialsStorageType='SingleUse'
  assert.equal((await h.review()).targets.length,0)
})
test('host policies do not trigger upstream configuration reads, and injected write targets are rejected',async()=>{
  const h=harness('FirewallEnabled')
  await assert.rejects(h.review(),e=>e.status===409)
  assert.equal(h.calls.length,1)
  const a={...base,targetId:id(2),version:'b'.repeat(64)}
  assert(controlAction.safeParse(a).success)
  for(const more of [{confirmed:false},{url:'/api/any'},{mfaEnabled:false},{targetId:'../host'},{sourceKey:'x'}])
    assert.equal(controlAction.safeParse({...a,...more}).success,false)
})
test('confirmed changes, infrastructure sessions and four-eyes requests are separate receipts',()=>{
  assert.deepEqual(controlReceipt('mfa',200,{mfaEnabled:true}),{state:'updated'})
  assert.equal(controlReceipt('hostTrust',200,{mode:'TrustAll'}),null)
  assert.deepEqual(controlReceipt('mfa',202,{id:id(15),operationId:1,state:'Pending'}),{state:'approval',id:id(15)})
  assert.deepEqual(controlReceipt('proxy',201,{id:id(15),sessionType:'Infrastructure'}),{state:'started',id:id(15)})
  assert.equal(controlReceipt('ssh',201,{id:id(15),sessionType:'Backup'}),null)
  assert.equal(controlReceipt('mfa',202,{}),null)
})
