// Open Backup UI v1.5.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),ts=require('typescript')
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file)
const {catalogCards,inventoryTypes,destinations}=require('../lib/inventory-catalog/model.ts')
const {pluginCards}=require('../lib/inventory-catalog/extension-catalog.ts')
const {availableRegistrationKinds,registrationKinds,registrationFields,registrationPayload,validateRegistration}=require('../lib/inventory-catalog/registration.ts')
const {managedServerTypes,pluginSetupHref}=require('../lib/inventory-catalog/platforms.ts')
const {InventoryCatalogCache,catalogScope}=require('../lib/inventory-catalog/cache.ts')
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const configured=Object.fromEntries(inventoryTypes.map(k=>[k,false]))
const snapshot={sourceName:'Test',objectsComplete:true,data:[],backups:{data:[]},latest:{}}
const obj=(n,p,points,b)=>({id:id(n),name:'Shared name',platformName:p,type:'VM',backupId:id(b),restorePointsCount:points})
const row=(type,when,jobId,result='Success')=>({id:id(jobId),type,name:'Backup '+jobId,lastRun:when,lastResult:result})
test('an accepted or external registration updates the tile without expiring the entire inventory on each visit',async()=>{
  let now=0,summaryReads=0,catalogBuilds=0
  let types=['ViHost']
  const cache=new InventoryCatalogCache(()=>now),signal=new AbortController().signal
  const readTypes=async()=>{summaryReads++;return types}
  const load=async observed=>({complete:true,configured:observed?.includes('ProxmoxNode')??null,build:++catalogBuilds})
  const scope=catalogScope('source','operator','1.3-rev3')
  const read=()=>cache.read(scope,readTypes,load,signal,false)
  const before=await read()
  assert.equal(before.configured,false)
  cache.registrationAccepted(scope)
  assert.equal(await read(),before) // VBR has accepted the write but still reports only VMware.
  assert.equal(summaryReads,2)
  types=['ProxmoxNode','ViHost']
  now+=5001
  const configured=await read()
  assert.equal(configured.configured,true)
  types=['ViHost','ProxmoxNode','ViHost']
  now+=5001
  assert.equal(await read(),configured)
  assert.equal(await read(),configured)
  assert.equal(summaryReads,4)
  assert.equal(catalogBuilds,2)
  assert.equal((await cache.read(catalogScope('source','viewer','1.3-rev3'),undefined,load,signal,false)).configured,null)
  types=['ViHost']
  assert.equal((await cache.read(scope,readTypes,load,signal,true)).configured,false)
})

test('a summary read started before registration cannot overwrite newer inventory',async()=>{
  const cache=new InventoryCatalogCache(),signal=new AbortController().signal
  let finish
  const load=async types=>({complete:true,types})
  const old=cache.read('source',()=>new Promise(resolve=>{finish=resolve}),load,signal,false)
  cache.registrationAccepted('source')
  const read=()=>cache.read('source',async()=>['ProxmoxNode'],load,signal,false)
  const current=await read()
  finish([])
  assert.deepEqual((await old).types,[])
  assert.deepEqual(current.types,['ProxmoxNode'])
  assert.equal(await read(),current)
})

test('an unavailable summary keeps registrations unknown and an expired session still requires sign-in',async()=>{
  const {VbrRecoveryError}=require('../lib/recovery/error.ts')
  const cache=new InventoryCatalogCache(),signal=new AbortController().signal
  const load=async types=>({complete:types!==null,types})
  const read=code=>cache.read('scope',async()=>{throw new VbrRecoveryError('upstream',code)},load,signal,true)
  assert.equal((await read(403)).types,null)
  await assert.rejects(read(401),error=>error.status===401)
})
test('catalog counts unique workloads with points and associates the date and result with the same latest job',()=>{
  const input={...snapshot,data:[obj(1,'VMware',2,10),obj(1,'VMware',4,11),obj(2,'VMware',0,12),obj(3,'HyperV',null,13)],
    backups:{data:[{id:id(10),jobId:id(20)}]}}
  const jobs=[row('VSphereBackup','2026-01-01T03:00:00Z',17),row('BackupCopy','2026-01-04T03:00:00Z',20,'Failed'),row('FileBackup','2026-01-05T03:00:00Z',21)]
  const cards=catalogCards(input,jobs,configured,{jobIds:new Set([id(17)]),protectedCount:null,partial:true})
  const vm=cards.find(c=>c.type==='vmware'),hv=cards.find(c=>c.type==='hyperv'),ad=cards.find(c=>c.type==='directory')
  assert.equal(vm.protectedCount,1);assert.equal(vm.lastJob.id,id(20));assert.equal(vm.lastJob.result,'Failed')
  assert.equal(vm.lastJob.date,'2026-01-04T03:00:00Z');assert.equal(hv.protectedCount,null);assert.equal(hv.partial,true)
  assert.equal(ad.lastJob.id,id(17));assert.equal(ad.protectedCount,null)
})
test('plug-in tiles follow advertised extensions, observed server registrations and attributable backup evidence',()=>{
  const snap={...snapshot,data:[obj(1,'Proxmox',2,10),obj(1,'Proxmox',2,11),obj(2,'Xen',4,12),obj(3,'AWS',2,13)]}
  const cards=pluginCards(['VeeamOne','Kasten','Proxmox','Xen'],snap,[row('ProxmoxBackupJob','2026-02-03T03:00:00Z',20)], [{type:'VbForAws'}],true)
  assert.deepEqual(cards.map(c=>c.key).sort(),['aws','proxmox','xcpng','xenserver'])
  assert.equal(cards.find(c=>c.key==='aws').configured,true)
  assert.equal(cards.find(c=>c.key==='aws').protectedCount,1)
  assert.equal(cards.find(c=>c.key==='proxmox').protectedCount,1)
  assert.equal(cards.find(c=>c.key==='xcpng').protectedCount,null)
  assert.equal(cards.find(c=>c.key==='xenserver').protectedCount,null)
  assert.equal(pluginCards(null,snapshot,[],[],false).length,0)
  assert.equal(new URL(destinations.hyperv,'http://local').searchParams.get('platform'),'hyperv')
  assert(managedServerTypes.hyperv.includes('SCVMM'))
  assert.equal(pluginSetupHref('gcp',true),'/vbr/inventory/providers/gcp/setup')
  assert.equal(pluginSetupHref('openstack',true),'/vbr/inventory/register/openstack')
  assert.equal(pluginSetupHref('proxmox',true),'/vbr/inventory/register/proxmox')
  assert.equal(pluginSetupHref('proxmox',false),'/vbr/inventory/platforms/proxmox')
  assert.equal(pluginSetupHref('gcp',false),'/vbr/inventory/platforms/gcp')
})
function sample(kind) {
  const fields=registrationFields(kind)
  return Object.fromEntries(fields.filter(f=>!f.optional).map(f=>[f.key,
    ['cloud','credentials','repositories','hosts','id'].includes(f.kind)?id(1):f.kind==='items'?'test01\ntest02':
    f.kind==='region'?'Global':f.kind==='adType'?'Computer':f.key==='url'?'https://example.test':'test01']))
}
test('every registration choice builds a typed payload for its family; forbidden inputs cannot change its target',()=>{
  for(const [family,kinds] of Object.entries(registrationKinds)){
    for(const kind of kinds){
      const values=sample(kind)
      assert.equal(validateRegistration(family,kind,values),true,kind)
      assert.equal(validateRegistration(family,kind,{...values,endpoint:'/other'}),false)
      const reviewed=kind==='ViHost'?{...values,certificateThumbprint:'AB'.repeat(20)}:values
      assert.equal(registrationPayload(family,kind,reviewed).type,['AWSMachines','AzureMachines'].includes(kind)?'CloudMachines':kind)
    }
  }
  assert.equal(validateRegistration('vmware','SCVMM',{}),false)
  const missing=sample('SMBShare');delete missing.cacheRepositoryId
  assert.equal(validateRegistration('unstructured','SMBShare',missing),false)
  assert.equal(validateRegistration('vmware','ViHost',{...sample('ViHost'),certificateThumbprint:'wrong'}),false)
  assert.equal(registrationPayload('groups','IndividualComputers',sample('IndividualComputers')).computers.length,2)
  assert.deepEqual(registrationPayload('unstructured','NFSShare',sample('NFSShare')).processing,{cacheRepositoryId:id(1),backupProxies:{autoSelectEnabled:true}})
})
test('registration offers only the source kinds supported by the selected VBR revision',()=>{
  assert.deepEqual(availableRegistrationKinds('vmware','1.3-rev0'),['ViHost','CloudDirectorHost'])
  assert.deepEqual(availableRegistrationKinds('vmware','1.3-rev3'),['ViHost','CloudDirectorHost','VcfAutomation'])
  assert.equal(availableRegistrationKinds('groups','1.3-rev0').includes('AWSMachines'),false)
  assert.equal(availableRegistrationKinds('groups','1.3-rev1').includes('AWSMachines'),true)
  assert.equal(availableRegistrationKinds('groups','1.3-rev1').includes('Iris'),false)
  assert.equal(availableRegistrationKinds('groups','1.3-rev2').includes('Iris'),true)
  assert.deepEqual(availableRegistrationKinds('unstructured','1.3-rev0'),[])
  assert.equal(availableRegistrationKinds('unstructured','1.3-rev1').includes('AzureDataLake'),false)
  assert.equal(availableRegistrationKinds('unstructured','1.3-rev2').includes('AzureDataLake'),true)
  assert.deepEqual(availableRegistrationKinds('openstack','1.3-rev2'),[])
  assert.deepEqual(availableRegistrationKinds('virtuozzo','1.3-rev2'),[])
  const values=sample('NASFiler')
  assert.deepEqual(registrationPayload('unstructured','NASFiler',values,'1.3-rev1').processing.backupProxies,{autoSelectEnabled:true})
  assert.equal(registrationPayload('unstructured','NASFiler',values,'1.3-rev2').processing.backupProxies,undefined)
  for (const kind of ['SCVMM','HvCluster']) {
    assert.equal(registrationPayload('hyperv',kind,sample(kind),'1.3-rev2').credentialsStorageType,undefined)
    assert.equal(registrationPayload('hyperv',kind,sample(kind),'1.3-rev3').credentialsStorageType,'Permanent')
  }
  assert.equal(registrationPayload('hyperv','HvServer',sample('HvServer'),'1.3-rev0').credentialsStorageType,'Permanent')
  for (const [revision,expected] of [['1.3-rev1',undefined],['1.3-rev2','PermanentCredentials']]) {
    assert.equal(registrationPayload('groups','ADObjects',sample('ADObjects'),revision).credentials.masterConnectionType,expected)
  }
})
test('VMware registration binds the reviewed certificate to its managed server request',()=>{
  const {vmwareCertificateRequest,vmwareCertificateResponse,vmwareConnectionError}=require('../lib/inventory-catalog/registration.ts')
  const host={name:'esx.example.test',credentialsId:id(1)}
  const sourceKey='fixture'
  for(const port of [undefined,'','8443']) {
    const connection=vmwareCertificateRequest.parse({...host,sourceKey,port})
    assert.equal(connection.port,port?8443:443)
  }
  for(const name of ['https://user:pass@example.test','host/path','host:443','169.0.0.300'])
    assert.equal(vmwareCertificateRequest.safeParse({...host,sourceKey,name}).success,false)
  assert.equal(vmwareCertificateRequest.safeParse({...host,sourceKey,type:'LinuxHost'}).success,false)
  const certificate={thumbprint:Array(20).fill('ab').join(':'),subject:'CN=ESXi',issuedBy:'Test CA',validFrom:'2024',validBy:'2027',isTrusted:false}
  const checked=vmwareCertificateResponse.parse({certificate:{...certificate,serverSecret:'private'},extra:'hidden'}).certificate
  assert.deepEqual(checked,{...certificate,thumbprint:'AB'.repeat(20)})
  assert.throws(()=>registrationPayload('vmware','ViHost',host))
  assert.equal(vmwareCertificateResponse.safeParse({certificate:{...certificate,thumbprint:'x'}}).success,false)
  assert.deepEqual(registrationPayload('vmware','ViHost',{...host,certificateThumbprint:checked.thumbprint,port:'8443'}),{
    type:'ViHost',...host,description:'',port:8443,certificateThumbprint:checked.thumbprint,
  })
  assert.equal(vmwareConnectionError({message:'Certificate does not match. Secret details.'}),'VBR could not verify the VMware certificate. Review the server certificate again.')
  assert.equal(vmwareConnectionError({message:'Unclassified failure with private diagnostics'}),null)
})
test('the registration API reads allowed VMware types and sends one ESXi registration using the negotiated legacy revision',async()=>{
  const model=require('../lib/inventory-catalog/registration.ts')
  const {TopologyRequestError}=require('../lib/topology/load.ts')
  const sourceKey='selected-source', calls=[]
  const mock={
    zod:require('zod'),'next/server':{NextResponse:Response},
    '@/lib/inventory-catalog/registration':model,'@/lib/vbr/view-requirements':require('../lib/vbr/view-requirements.ts'),
    '@/lib/server/kiosk-http':{readBody:req=>req.json()},'@/lib/server/request-origin':{isSameApplicationOrigin:()=>true},
    '@/lib/operations/load':{readOperationsCollection:async()=>({data:[]})},'@/lib/topology/load':{TopologyRequestError},
    '@/lib/server/vbr-read':{withVbrRead:async(req,load)=>{
      try {return Response.json(await load(null,'Fixture',null,{sourceKey,getRevision:async()=>'1.3-rev0'}))}
      catch(error){return Response.json({error:error.message},{status:error.status})}
    }},
    '@/lib/server/vbr-write-source':{selectedVbrWriteSource:async()=>({target:'https://fixture.invalid',token:'fixture'})},
  }
  const file=require.resolve('../app/api/vbr/inventory-catalog/register/route.ts'), handler={}
  require('node:vm').runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
    exports:handler,require:key=>mock[key],URL,AbortSignal,fetch:async(url,init)=>{
      calls.push({url:url.href,init});return Response.json({id:id(9)},{status:201})
    },
  })
  const setup=await handler.GET({nextUrl:new URL('https://fixture.invalid/api/vbr/inventory-catalog/register?family=vmware')})
  assert.deepEqual((await setup.json()).kinds,['ViHost','CloudDirectorHost'])
  const submit=(kind,values)=>handler.POST(new Request('https://fixture.invalid/api/vbr/inventory-catalog/register',{
    method:'POST',body:JSON.stringify({sourceKey,family:'vmware',kind,values}),
  }))
  assert.equal((await submit('VcfAutomation',sample('VcfAutomation'))).status,409)
  assert.equal(calls.length,0)
  const result=await submit('ViHost',{...sample('ViHost'),certificateThumbprint:'AB'.repeat(20)})
  assert.equal(result.status,202)
  assert.deepEqual(await result.json(),{sessionId:id(9)})
  assert.equal(calls.length,1)
  assert.equal(calls[0].init.headers['x-api-version'],'1.3-rev0')
  assert.equal(calls[0].url,'https://fixture.invalid/api/v1/backupInfrastructure/managedServers')
})
test('VMware certificate lookup calls only the VBR connection endpoint and returns displayable certificate fields',async()=>{
  const route=require.resolve('../app/api/vbr/inventory-catalog/register/certificate/route.ts')
  const model=require('../lib/inventory-catalog/registration.ts')
  const {TopologyRequestError}=require('../lib/topology/load.ts')
  const sourceKey='selected-source',credentialsId=id(5),calls=[]
  const presentation={subject:'CN=esx',issuedBy:'Test CA',validFrom:'2024',validBy:'2027',isTrusted:false,thumbprint:'AB'.repeat(32)}
  const exports={},imports={
    'next/server':{NextResponse:Response},'@/lib/inventory-catalog/registration':model,
    '@/lib/server/kiosk-http':{readBody:req=>req.json()},'@/lib/server/request-origin':{isSameApplicationOrigin:()=>true},
    '@/lib/topology/load':{TopologyRequestError},
    '@/lib/server/vbr-write-source':{selectedVbrWriteSource:()=>({target:'https://vbr.example.test',token:'synthetic'})},
    '@/lib/server/vbr-read':{withVbrRead:async(req,fn)=>{
      try {return Response.json(await fn(null,null,null,{signal:req.signal,sourceKey,getRevision:()=> '1.3-rev0'}))}
      catch(e){return Response.json({error:e.message},{status:e.status})}
    }},
  }
  require('node:vm').runInNewContext(ts.transpileModule(fs.readFileSync(route,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{
    exports,require:key=>imports[key],URL,fetch:async(url,init)=>{
      calls.push({url:url.href,init})
      return Response.json({certificate:{...presentation,privateDiagnostic:'internal'}},{status:201})
    },
  })
  const request=body=>new Request('https://app.example.test/api/vbr/inventory-catalog/register/certificate',{method:'POST',body:JSON.stringify(body)})
  const info={sourceKey,name:'esx.example.test',credentialsId}
  assert.equal((await exports.POST(request({...info,sourceKey:'previous-source'}))).status,409)
  assert.equal((await exports.POST(request({...info,type:'WindowsHost'}))).status,400)
  assert.equal(calls.length,0)
  const reply=await exports.POST(request(info))
  assert.equal(reply.status,200)
  assert.deepEqual(await reply.json(),{certificate:presentation})
  assert.equal(calls.length,1)
  assert.equal(calls[0].url,'https://vbr.example.test/api/v1/connectionCertificate')
  assert.equal(calls[0].init.method,'POST')
  assert.equal(calls[0].init.headers['x-api-version'],'1.3-rev0')
  assert.deepEqual(JSON.parse(calls[0].init.body),{serverName:info.name,credentialsId,port:443,type:'ViHost'})
})
test('inline VMware credentials bind a single standard-account write to the selected VBR and expose only picker fields',async()=>{
  const route=require.resolve('../app/api/vbr/inventory-catalog/register/credentials/route.ts')
  const {TopologyRequestError}=require('../lib/topology/load.ts')
  const sourceKey='selected-source', calls=[]
  const input={sourceKey,username:' root ',password:'  fixture with spaces  ',description:' ESXi test '}
  const record={id:id(9),type:'Standard',username:'root',description:'ESXi test',password:'sensitive-fixture'}
  let respond=()=>Response.json(record,{status:201}), revision='1.3-rev3'
  const exports={}, imports={
    zod:require('zod'),'next/server':{NextResponse:Response},
    '@/lib/inventory-catalog/registration':require('../lib/inventory-catalog/registration.ts'),
    '@/lib/server/kiosk-http':{readBody:r=>r.json()},
    '@/lib/server/request-origin':{isSameApplicationOrigin:r=>r.headers.get('origin')==='https://app.example.test'},
    '@/lib/topology/load':{TopologyRequestError},
    '@/lib/server/vbr-read':{withVbrRead:async(req,fn)=>{
      try{return Response.json(await fn(null,null,null,{sourceKey,getRevision:()=>revision}))}
      catch(e){return Response.json({error:e.message},{status:e.status})}
    }},
    '@/lib/server/vbr-write-source':{selectedVbrWriteSource:()=>({target:'https://vbr.example.test',token:'test-token'})},
  }
  const code=ts.transpileModule(fs.readFileSync(route,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  require('node:vm').runInNewContext(code,{exports,require:k=>imports[k],URL,AbortSignal,fetch:async(url,init)=>{
    calls.push({url:url.href,init})
    return respond()
  }})
  const send=(body,origin='https://app.example.test',site='same-origin')=>exports.POST(new Request('https://app.example.test/api/vbr/inventory-catalog/register/credentials',{
    method:'POST',headers:{...(origin?{origin}:{}),'Sec-Fetch-Site':site,'Content-Type':'application/json'},body:JSON.stringify(body),
  }))
  assert.equal((await send(input,null)).status,403)
  assert.equal((await send(input,'https://app.example.test','cross-site')).status,403)
  assert.equal((await send(input,'https://other.example.test')).status,403)
  assert.equal((await send({...input,sourceKey:'changed-source'})).status,409)
  assert.equal((await send({...input,type:'Linux'})).status,400)
  assert.equal((await send({...input,username:'  '})).status,400)
  assert.equal((await send({...input,password:''})).status,400)
  assert.equal(calls.length,0)
  revision='1.3-rev0'
  const created=await send(input)
  assert.equal(created.status,201)
  assert.match(created.headers.get('cache-control'),/no-store/)
  assert.deepEqual(await created.json(),{credential:{id:id(9),name:'root (ESXi test)',type:'Standard'}})
  const {url,init}=calls[0]
  assert.equal(url,'https://vbr.example.test/api/v1/credentials')
  assert.equal(init.method,'POST')
  assert.equal(init.redirect,'error')
  assert.equal(init.cache,'no-store')
  assert.equal(init.headers['x-api-version'],'1.3-rev0')
  assert.deepEqual(JSON.parse(init.body),{type:'Standard',username:'root',password:input.password,description:'ESXi test'})
  for(const status of [400,403,500,201]){
    respond=()=>Response.json({message:'sensitive-fixture'},{status})
    const failed=await send(input)
    const error=await failed.json()
    assert.equal(failed.status,status===201 || status===500 ? 502 : status)
    assert.equal(error.uncertain,status===201 || status===500)
    assert(!JSON.stringify(error).includes('sensitive-fixture'))
  }
  respond=()=>{throw Error('sensitive-fixture')}
  assert.equal((await(await send(input)).json()).uncertain,true)
  assert.equal(calls.length,6)
  const ssh = {...input, platform:'proxmox', sshPort:2222, elevate:true}
  assert.equal((await send(ssh)).status,409)
  revision='1.3-rev3'
  assert.equal((await send({...ssh,sshPort:65536})).status,400)
  assert.equal((await send({...ssh,sourceKey:'another-source'})).status,409)
  assert.equal(calls.length,6)
  respond=()=>Response.json({...record,type:'Linux',uniqueId:id(12),authenticationType:'Password'},{status:201})
  const saved=await send(ssh)
  assert.equal(saved.status,201)
  assert.deepEqual(await saved.json(),{credential:{id:id(12),name:'root (ESXi test)',type:'Linux'}})
  assert.deepEqual(JSON.parse(calls.at(-1).init.body),{type:'Linux',username:'root',password:input.password,description:'ESXi test',
    authenticationType:'Password',SSHPort:2222,elevateToRoot:false,addToSudoers:false,useSu:false})
  assert.equal((await send({...ssh,username:'Root'})).status,201)
  assert.equal(JSON.parse(calls.at(-1).init.body).elevateToRoot,true)
  assert.equal((await send({...ssh,username:'veeam',elevate:false})).status,201)
  assert.equal(JSON.parse(calls.at(-1).init.body).elevateToRoot,false)
  respond=()=>Response.json(record,{status:201})
  assert.equal((await(await send(ssh)).json()).uncertain,true)
  assert.equal(calls.length,10)
})
test('cloud inventory picks the latest execution for each provider with its own result and detail URL', async()=>{
  const {readCloudRuns}=require('../lib/inventory-catalog/cloud-runs.ts')
  const now=Date.parse('2026-12-03T00:00:00Z')
  const policy=(n,provider,latestRunTime,policyStatus)=>({
    id:id(n),name:'Policy '+n,policyType:'workload',isEnabled:false,appliance:{name:'Appliance',type:provider},policyStatus,latestRunTime,
    nextRunTime:'2099-01-01T00:00:00Z',modificationTime:'2098-01-01T00:00:00Z',
  })
  const records=[policy(1,'Aws',null,'Success'),policy(2,'Aws','invalid','Failed'),policy(3,'Azure','2026-12-02T00:00:00Z','Warning'),
    policy(4,'Aws','2026-03-04T12:00:08Z','Failed'),policy(5,'Aws','2099-01-01T00:00:00Z','Success'),policy(6,'Google',undefined,'Warning')]
  const runs=await readCloudRuns(async(path,options)=>{
    assert.equal(path,'/private-api/v1/publicCloud/policies/scheduleBased')
    return {data:records.slice(options.body.skip,options.body.skip+2),pagination:{skip:options.body.skip,total:records.length}}
  },now)
  const jobs=[row('CloudBackupAWS','2026-02-01T00:00:00Z',101),row('CloudBackupAzure','2026-12-02T01:00:00Z',102,'Failed'),row('CloudBackupGoogle','2099-01-01T00:00:00Z',103)]
  const all=pluginCards(['AWS','Azure','GCP'],snapshot,jobs,[],true,runs,now)
  const by=Object.fromEntries(all.map(c=>[c.key,c]))
  assert.deepEqual(by.aws.lastJob,{id:id(4),name:'Policy 4',date:'2026-03-04T12:00:08Z',result:'Failed',href:'/vbr/jobs/cloud-policies/schedule-based/'+id(4)})
  assert.equal(by.azure.lastJob.href,'/vbr/jobs/'+id(102))
  assert.equal(by.azure.lastJob.result,'Failed')
  assert.equal(by.gcp.lastJob,null)
  assert.equal(by.gcp.cloudHistoryUnavailable,false)
  const partial=pluginCards(['Azure','Proxmox'],snapshot,jobs,[],true,null,now)
  assert.equal(partial.find(c=>c.key==='azure').cloudHistoryUnavailable,true)
  assert.equal(partial.find(c=>c.key==='azure').lastJob.href,by.azure.lastJob.href)
  assert.equal(partial.find(c=>c.key==='proxmox').cloudHistoryUnavailable,false)
})
