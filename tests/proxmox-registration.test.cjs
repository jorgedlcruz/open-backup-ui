// Open Backup UI v1.5.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),ts=require('typescript')
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file)
const {runProxmoxRegistration,proxmoxRequest}=require('../lib/inventory-catalog/proxmox-registration.ts')
const {openProxmoxService}=require('../lib/server/vbr-proxmox-service.ts')
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const target={sourceKey:'source',action:'checkSsh',host:'pve.lab',port:8006,credentialsId:uuid(2),description:'Cluster'}
function fixture() {
  const calls=[],node={name:'node1',ipOrDnsName:'10.0.0.2',connectionValidationResult:{errorType:'Certificate',certificateInfo:{thumbprint:'AA'}}}
  const ssh={errorType:'Certificate',certificateBase64:'ssh-host-fingerprint',sshKeyType:'rsa',sshKeySize:3072}
  const nodes=[node]
  const service={id:uuid(1),async post(op,body) {
    calls.push({op,body})
    if (op==='ssh') return ssh
    if (op==='nodes') return {nodes}
    if (op==='storage') return {results:[{id:'local',name:'Local storage'}]}
    if (op==='register') return {sessionId:uuid(3)}
  }}
  const run=(action,scope='tester',now=1000)=>runProxmoxRegistration({...action,sourceKey:target.sourceKey},scope,service,async id=>id===uuid(2)?{}:undefined,now)
  return {calls,node,nodes,ssh,run,service}
}
test('Proxmox registration submits only reviewed nodes and listed storage; concurrent final submissions have one native write',async()=>{
  const {calls,run}=fixture()
  const {reviewId:keyId,ssh}=await run(target)
  assert.deepEqual(ssh,{trusted:false,fingerprint:'ssh-host-fingerprint',keyType:'rsa',keySize:3072})
  await assert.rejects(run({action:'register',reviewId:keyId}),/Review the Proxmox cluster/)
  await assert.rejects(run({action:'discover',reviewId:keyId},'other'),/expired/)
  const {nodes,reviewId}=await run({action:'discover',reviewId:keyId})
  assert.notEqual(reviewId,keyId)
  assert.deepEqual(nodes,[{name:'node1',host:'10.0.0.2',trusted:false,thumbprint:'AA'}])
  await assert.rejects(run({action:'storage',reviewId,node:'other'}),/discovered/)
  await run({action:'storage',reviewId,node:'node1'})
  assert.equal(calls.at(-1).body.entryPointNodeConnection.certificateThumbprint,null)
  await assert.rejects(run({action:'register',reviewId,storageByNode:{node1:'wrong'}}),/available/)
  const request={action:'register',reviewId,storageByNode:{node1:'local'}}
  const [first,second]=await Promise.allSettled([run(request),run(request)])
  assert.deepEqual(first.value,{sessionId:uuid(3)})
  assert.match(second.reason.message,/expired/)
  assert.equal(calls.filter(c=>c.op==='register').length,1)
  assert.deepEqual(calls.at(-1).body,{ipOrDnsName:'pve.lab',port:8006,credentialsTag:uuid(2),sshKeyFingerprint:'ssh-host-fingerprint',description:'Cluster',
    nodes:[{name:'node1',ipOrDnsName:'10.0.0.2',certificateThumbprint:'AA',defaultSnapshotStorage:'local'}]})
})
test('trusted SSH connections still require a host key for fresh registration; storage and node TLS pins have different sources',async()=>{
  const {calls,nodes,ssh,run}=fixture()
  ssh.errorType='None'
  delete ssh.certificateBase64
  ssh.certificateInfo={thumbprint:'entry-point-TLS'}
  await assert.rejects(run(target),/SSH host key/)
  assert.deepEqual(calls.map(call=>call.op),['ssh'])
  ssh.certificateBase64='known-ssh-key'
  const key=await run(target)
  assert.equal(key.ssh.trusted,true)
  nodes.push({name:'node2',ipOrDnsName:'10.0.0.3',connectionValidationResult:{errorType:'None',certificateBase64:'',certificateInfo:{thumbprint:'node-2-TLS'}}})
  const {reviewId}=await run({action:'discover',reviewId:key.reviewId})
  assert.equal(calls.at(-1).body.certificateThumbprint,null)
  await run({action:'storage',reviewId,node:'node1'})
  assert.deepEqual(calls.at(-1).body,{entryPointNodeConnection:{ipOrDnsName:'pve.lab',port:8006,credentialsTag:uuid(2),
    sshKeyFingerprint:'known-ssh-key',certificateThumbprint:'entry-point-TLS'},nodeName:'node1'})
  await run({action:'register',reviewId})
  assert.deepEqual(calls.at(-1).body,{ipOrDnsName:'pve.lab',port:8006,credentialsTag:uuid(2),description:'Cluster',
    sshKeyFingerprint:'known-ssh-key',nodes:[
      {name:'node1',ipOrDnsName:'10.0.0.2',certificateThumbprint:'AA',defaultSnapshotStorage:null},
      {name:'node2',ipOrDnsName:'10.0.0.3',certificateThumbprint:'',defaultSnapshotStorage:null},
    ]})
})
test('changed identity, an entirely unreachable cluster, expired reviews and unsupported hosts cannot submit',async()=>{
  const {run,calls,node}=fixture()
  assert.equal(proxmoxRequest.safeParse({...target,host:'::1'}).success,false)
  assert.equal(proxmoxRequest.safeParse({...target,host:'https://a/pve'}).success,false)
  const {reviewId:keyId}=await run(target)
  const {reviewId}=await run({action:'discover',reviewId:keyId})
  node.connectionValidationResult.certificateInfo.thumbprint='BB'
  const newer=await run({action:'discover',reviewId:keyId})
  assert.notEqual(newer.reviewId,reviewId)
  await assert.rejects(run({action:'register',reviewId}),/certificate changed/)
  const second=await run(target)
  node.connectionValidationResult.errorType='Other'
  await assert.rejects(run({action:'discover',reviewId:second.reviewId}),/could not connect to any cluster node/)
  await assert.rejects(run({action:'discover',reviewId:second.reviewId},'tester',720000),/expired/)
  assert.ok(!calls.some(c=>c.op==='register'))
})
test('partial cluster review requires explicit acknowledgement and submits every discovered node without pinning a warning certificate',async()=>{
  const {calls,nodes,run}=fixture()
  nodes.push(
    {name:'node2',ipOrDnsName:'10.0.0.3',connectionValidationResult:{errorType:'Other',certificateInfo:{thumbprint:'not-approved'}}},
    {name:'node3',ipOrDnsName:'10.0.0.4',connectionValidationResult:{errorType:'ExperimentalVersion'}},
  )
  const key=await run(target)
  const review=await run({action:'discover',reviewId:key.reviewId})
  assert.deepEqual(review.nodes.slice(1),[
    {name:'node2',host:'10.0.0.3',trusted:false,thumbprint:null,issue:'unavailable'},
    {name:'node3',host:'10.0.0.4',trusted:false,thumbprint:null,issue:'experimental'},
  ])
  const submit={action:'register',reviewId:review.reviewId}
  assert.equal(proxmoxRequest.safeParse({...submit,sourceKey:'source',acceptNodeWarnings:'true'}).success,false)
  await assert.rejects(run(submit),/Confirm the cluster node warnings/)
  await assert.rejects(run({...submit,acceptNodeWarnings:false}),/Confirm the cluster node warnings/)
  assert.ok(!calls.some(c=>c.op==='register'))
  await run({...submit,acceptNodeWarnings:true})
  assert.deepEqual(calls.at(-1).body.nodes,[
    {name:'node1',ipOrDnsName:'10.0.0.2',certificateThumbprint:'AA',defaultSnapshotStorage:null},
    {name:'node2',ipOrDnsName:'10.0.0.3',certificateThumbprint:'',defaultSnapshotStorage:null},
    {name:'node3',ipOrDnsName:'10.0.0.4',certificateThumbprint:'',defaultSnapshotStorage:null},
  ])
})
test('warning acknowledgement stays bound to each observed validation status and any presented thumbprint',async()=>{
  const {calls,nodes,run}=fixture()
  const validation={errorType:'Other',certificateInfo:{thumbprint:'original'}}
  nodes.push({name:'node2',ipOrDnsName:'10.0.0.3',connectionValidationResult:validation})
  const key=await run(target)
  for (const change of [
    ()=>{validation.errorType='ExperimentalVersion'},
    ()=>{validation.certificateInfo.thumbprint='changed'},
    ()=>{validation.errorType='Certificate'},
  ]) {
    const {reviewId}=await run({action:'discover',reviewId:key.reviewId})
    change()
    await assert.rejects(run({action:'register',reviewId,acceptNodeWarnings:true}),/node status or a certificate changed/)
  }
  assert.ok(!calls.some(c=>c.op==='register'))
})
test('extension tokens stay within the discovered same-origin proxy and writes are never retried',async()=>{
  const origin=new URL('https://vbr.invalid'),instanceId=uuid(11),prefix='/extension/'+instanceId,uri=prefix+'/'
  let info={data:[{type:'Proxmox',instanceId,uri}]}
  const calls=[],json=async(url,method,headers,body)=>{
    calls.push({url,method,headers,body})
    if (url.pathname==='/private-api/oauth2/vbr_extension') return {status:200,value:{access_token:'plugin-test'}}
    return {status:503,value:null}
  }
  const open=()=>openProxmoxService(origin,async()=>info,async()=>'web-test',json,new AbortController().signal)
  const connection=await open()
  await assert.rejects(connection.post('register',{}),e=>e.status===502 && e.uncertain)
  assert.equal(calls.length,2)
  assert.equal(calls[0].headers.Authorization,'Bearer web-test')
  assert.deepEqual(Object.fromEntries(new URLSearchParams(calls[0].body)),{grant_type:'vbr_common_auth',instance_id:instanceId,type:'Proxmox'})
  assert.equal(calls[1].headers.Authorization,'Bearer plugin-test')
  assert.equal(calls[1].url.href,origin.origin+prefix+'/api/v1/proxmox/clusters')
  info.data[0].uri='https://different.invalid'+uri
  await assert.rejects(open(),/unavailable/)
  assert.equal(calls.length,2)
})
test('discovery distinguishes confirmed missing sudo from a generic plug-in error and exposes no upstream details',async()=>{
  const instanceId=uuid(1),uri='/extension/'+instanceId+'/',origin=new URL('https://vbr.invalid')
  let response={status:500,value:{title:'Internal error',detail:'',traceId:'private-trace'}}
  const requests=[]
  const service=await openProxmoxService(origin,async()=>({data:[{type:'Proxmox',instanceId,uri}]}),async()=>'web',
    async(url,method,headers,body)=>{
      if (url.pathname==='/private-api/oauth2/vbr_extension') return {status:200,value:{access_token:'platform'}}
      requests.push(JSON.parse(body))
      return response
    },new AbortController().signal)
  await assert.rejects(service.post('nodes',{},{}),e=>e.status===502 && !e.uncertain && /service log/.test(e.message) && !/sudo|private/.test(e.message))
  await assert.rejects(service.post('nodes',{},{rootWithSudo:true}),e=>e.status===502 && /If sudo is unavailable/.test(e.message) && !/private/.test(e.message))
  response.value.detail='bash: sudo: command not found; confidential diagnostic'
  await assert.rejects(service.post('nodes',{},{}),e=>/reported that sudo is unavailable/.test(e.message) && !/confidential|private/.test(e.message))
  response.status=403
  await assert.rejects(service.post('nodes',{},{rootWithSudo:true}),e=>e.status===403 && !/sudo|private/.test(e.message))
  assert.deepEqual(requests,[{},{},{},{}])
})
function registrationRoute(rows,service={},cache={}) {
  const imports={
    'next/server':{NextResponse:Response}, zod:require('zod'),
    '@/lib/inventory-catalog/proxmox-registration':{runProxmoxRegistration,proxmoxRequest},
    '@/lib/inventory-catalog/cache':cache,
    '@/lib/inventory-catalog/registration':require('../lib/inventory-catalog/registration.ts'),
    '@/lib/operations/load':{readOperationsCollection:async(read,path,schema)=>({data:rows.map(row=>schema.parse(row))})},
    '@/lib/recovery/error':require('../lib/recovery/error.ts'),
    '@/lib/server/kiosk-http':{readBody:req=>req.json()},
    '@/lib/server/request-origin':require('../lib/server/request-origin.ts'),
    '@/lib/vbr/view-requirements':{supportsVbrRevision:()=>true},
    '@/lib/server/vbr-read':{withVbrRead:async(req,fn)=>Response.json(await fn(null,'vbr',null,{
      cacheKey:'scope',sourceKey:'one',explorerPrincipalKey:'operator',getRevision:async()=>'1.3-rev3',getExplorer:()=>({getProxmoxService:()=>service})}))},
  }
  const file=require('node:path').join(__dirname,'../app/api/vbr/inventory-catalog/register/proxmox/route.ts')
  const module={exports:{}}
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  require('node:vm').runInNewContext(code,{exports:module.exports,require:key=>imports[key]})
  return module.exports
}
const routeUrl='http://localhost/api/vbr/inventory-catalog/register/proxmox'
test('Proxmox options keep saved Linux password accounts selectable and expose a sudo hint only for the exact root account',async()=>{
  const rows=[
    {username:'root',elevateToRoot:true,useSu:false}, {username:'root',elevateToRoot:false},
    {username:'Root',elevateToRoot:true}, {username:'root',elevateToRoot:true,useSu:true},
    {username:'tester',authenticationType:'PrivateKey'},
  ].map((values,index)=>({id:uuid(index+11),type:'Linux',authenticationType:'Password',password:'private-fixture',...values}))
  const result=await registrationRoute(rows).GET(new Request(routeUrl))
  assert.equal(result.status,200)
  const {credentials}=await result.json()
  assert.equal(credentials.length,4)
  assert.equal(credentials[0].rootWithSudo,true)
  assert.ok(credentials.slice(1).every(c=>!Object.hasOwn(c,'rootWithSudo')))
  assert.ok(!JSON.stringify(credentials).match(/elevateToRoot|useSu|private-fixture/))
})
test('the registration route invalidates only the submitting inventory scope once VBR accepts the cluster',async t=>{
  const {InventoryCatalogCache,catalogScope}=require('../lib/inventory-catalog/cache.ts')
  const cache=new InventoryCatalogCache(()=>1000)
  const invalidations=t.mock.method(cache,'registrationAccepted')
  const {service,calls}=fixture()
  const route=registrationRoute([{id:target.credentialsId,type:'Linux',authenticationType:'Password'}],service,{inventoryCatalogCache:cache,catalogScope})
  const post=input=>route.POST(new Request(routeUrl,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sourceKey:'one',...input})}))
  const current=catalogScope('scope','operator','1.3-rev3')
  const other=catalogScope('scope','different-operator','1.3-rev3')
  const read=(scope,types)=>cache.read(scope,async()=>types,async types=>({complete:true,types}),new AbortController().signal,false)
  await Promise.all([read(current,[]),read(other,[])])

  const ssh=await post({...target,sourceKey:'one'})
  assert.equal(ssh.status,200)
  const key=await ssh.json()
  const discover=await post({action:'discover',reviewId:key.reviewId})
  assert.equal(discover.status,200)
  const {reviewId}=await discover.json()
  const invalid=await post({action:'register',reviewId,storageByNode:{node1:'not-reviewed'}})
  assert.equal(invalid.status,400)
  assert.equal(invalidations.mock.callCount(),0)

  const accepted=await post({action:'register',reviewId})
  assert.equal(accepted.status,202)
  assert.deepEqual(await accepted.json(),{sessionId:uuid(3)})
  assert.equal((await post({action:'register',reviewId})).status,409)
  assert.equal(calls.filter(({op})=>op==='register').length,1)
  assert.equal(invalidations.mock.callCount(),1)
  assert.equal(invalidations.mock.calls[0].arguments[0],current)
  assert.deepEqual((await read(current,['ProxmoxNode'])).types,['ProxmoxNode'])
  assert.deepEqual((await read(other,['ProxmoxNode'])).types,[])
})
