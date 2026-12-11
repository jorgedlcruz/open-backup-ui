// Open Backup UI v1.5.0
const {test}=require('node:test')
const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript'),Module=require('node:module')
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,file)
const api=require('../lib/server/proxmox-workers.ts'),{openProxmoxService}=require('../lib/server/vbr-proxmox-service.ts')
const {VbrRecoveryError}=require('../lib/recovery/error.ts')
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const hostId=uuid(1),workerId=uuid(2),sessionId=uuid(3),sourceKey='source'
const draft={action:'create',sourceKey,hostId,name:'proxmox-worker',description:'Fixture',storageId:'VMs',networkId:'vmbr0',
  maxConcurrentTasks:4,cpuCount:6,memoryGb:6,dhcp:true,automaticDns:true,dnsServers:[],enableUpdater:true,testAfterCreate:true}
const page=(results,offset=0,totalCount=results.length)=>({results,offset,totalCount})
function fixture(){
  const writes=[],validations=[]
  const service={workers:async()=>page([{id:workerId,configuration:{name:'Existing worker',clusterName:'pve01'},status:'Available'}]),
    clusters:async()=>[{id:hostId,name:'pve01',state:'Available',address:'10.1.1.1'}],
    workerDefaults:async()=>({clusterId:hostId,name:'',description:'Native',storageContainerId:'VMs',maxConcurrentTasks:4,cpuCount:6,memoryGb:6,
      networkSettings:{networks:[{networkId:'vmbr0',obtainIpAutomatically:true}],obtainDnsAutomatically:true},updaterInternetProxySettings:{internetConnectionEnabled:true}}),
    workerPlacement:async(resource,id,offset)=>{assert.equal(id,hostId);assert.equal(offset,0);return page(resource==='storages'?[{id:'VMs',name:'VMs',freeSpace:123}]:[{id:'vmbr0',name:'bridge'}])},
    validateWorkerName:async()=>({isValid:true}),validateWorkerNetwork:async body=>{validations.push(body);return {[Object.keys(body.networks)[0]]:{}}},
    createWorker:async(body,test)=>{writes.push({body,test});return {id:workerId,testSessionId:sessionId}},
    testWorker:async id=>{writes.push({id});return {sessionId}},workerSession:async id=>({id,state:'Finished',result:'Warning'}),
  }
  return {service,writes,validations}
}
test('worker options come from the selected host, and a single native create both deploys and requests its test',async()=>{
  const {service,writes,validations}=fixture()
  const options=await api.workerPlacement(service,hostId)
  assert.equal(options.defaults.cpuCount,6);assert.equal(options.storages[0].freeBytes,123)
  assert.deepEqual(await api.listWorkers(service),[{id:workerId,name:'Existing worker',hostName:'pve01',status:'Available'}])
  assert.deepEqual(await api.submitWorker(api.workerAction.parse(draft),service),{workerId,testSessionId:sessionId})
  assert.equal(writes.length,1)
  assert.deepEqual(writes[0],{test:true,body:{name:draft.name,description:'Fixture',clusterId:hostId,storageContainerId:'VMs',maxConcurrentTasks:4,cpuCount:6,memoryGb:6,
    networkSettings:{networks:[{networkId:'vmbr0',networkName:'bridge',obtainIpAutomatically:true}],obtainDnsAutomatically:true,dnsServers:[]},
    updaterInternetProxySettings:{internetConnectionEnabled:true,inheritProxySettings:true}}})
  assert.equal(Object.keys(validations[0].networks).length,1)
  assert.deepEqual(await api.submitWorker({action:'test',sourceKey,workerId},service),{sessionId})
  assert.deepEqual(writes[1],{id:workerId})
})
test('unavailable host, invalid placement, rejected network/name and invalid input prevent deployment',async()=>{
  const {service,writes}=fixture()
  for(const fields of [{hostId:uuid(7)},{storageId:'stale'},{networkId:'stale'}])
    await assert.rejects(api.submitWorker({...draft,...fields},service),e=>e.status===409)
  assert.equal(api.workerAction.safeParse({...draft,dhcp:false}).success,false)
  assert.equal(api.workerAction.safeParse({...draft,vmId:4}).success,false)
  assert.equal(api.workerAction.safeParse({...draft,maxConcurrentTasks:129}).success,false)
  service.validateWorkerNetwork=async()=>({});await assert.rejects(api.submitWorker(draft,service),/network settings/)
  service.validateWorkerName=async()=>({isValid:false});await assert.rejects(api.submitWorker(draft,service),/worker name/)
  await assert.rejects(api.submitWorker({action:'test',sourceKey,workerId:uuid(8)},service),/worker is unavailable/)
  assert.equal(writes.length,0)
})
test('static configuration is submitted as reviewed; missing test receipt preserves a successful deployment',async()=>{
  const {service,writes}=fixture()
  service.createWorker=async(body,test)=>{writes.push({body,test});return {id:workerId,testSessionId:null}}
  const v={...draft,dhcp:false,ipAddress:'192.0.2.15',subnetMask:'255.255.255.0',gateway:'192.0.2.1',vlan:42,
    automaticDns:false,dnsServers:['192.0.2.10'],vmId:308}
  assert.deepEqual(await api.submitWorker(api.workerAction.parse(v),service),{workerId})
  assert.equal(writes.length,1);assert.equal(writes[0].body.proxmoxVmId,308)
  assert.deepEqual(writes[0].body.networkSettings.networks[0],{networkId:'vmbr0',networkName:'bridge',obtainIpAutomatically:false,
    ipAddress:'192.0.2.15',subnetMask:'255.255.255.0',defaultGateway:'192.0.2.1',vlan:42})
  service.createWorker=async()=>null
  await assert.rejects(api.submitWorker(draft,service),e=>e.uncertain===true)
})
test('test polling binds to the exact receipt and falls back to core sessions only when plug-in ID is absent',async()=>{
  const {service}=fixture();let reads=0
  const read=async path=>{reads++;assert.equal(path,'/api/v1/sessions/'+sessionId);return {id:sessionId,state:'Stopped',result:{result:'Failed',message:'Test failed'}}}
  assert.equal((await api.workerTestSession(service,sessionId,read)).result,'Warning');assert.equal(reads,0)
  service.workerSession=async()=>{throw new VbrRecoveryError('Missing',404)}
  assert.deepEqual(await api.workerTestSession(service,sessionId,read),{id:sessionId,state:'Stopped',result:'Failed',message:'Test failed',terminal:true})
  service.workerSession=async()=>({id:workerId,state:'Finished',result:'Success'})
  await assert.rejects(api.workerTestSession(service,sessionId,read),/different worker test/)
  service.workerSession=async()=>{throw new VbrRecoveryError('Denied',403)}
  await assert.rejects(api.workerTestSession(service,sessionId,read),e=>e.status===403);assert.equal(reads,1)
})
test('a fresh worker list exposes its last recorded test and drops absent or invalid session IDs',async()=>{
  const {service}=fixture()
  service.workers=async()=>page([sessionId,uuid(0).replace('4000-8000','0000-0000'),undefined].map((id,index)=>({
    id:uuid(index+1),name:'Worker '+index,lastTestSession:id?{id,status:'Failed'}:null,
  })))
  const workers=await api.listWorkers(service)
  assert.deepEqual(workers.map(w=>w.lastTestSessionId),[sessionId,undefined,undefined])
})
test('native worker errors retain a safe actionable event without exporting VBR diagnostic context',async()=>{
  const {service}=fixture()
  const diagnostic='Failed to upload the worker image to the disabled storage local'
  const session={id:sessionId,sessionType:'TestWorker',state:'Finished',status:'Failed',result:'Error',progressState:{events:[
    {severity:'Error',message:'Earlier error'},
    {severity:'Error',message:diagnostic+'\nStack trace: hidden',context:{authorization:'hidden'}},
    {severity:'Warning',message:'Secondary warning'},
    {severity:'Error',message:'Error fetching https://server.example/?key=hidden'},
    {severity:'Error',message:'Authorization: Bearer hidden'},
    {severity:'Information',message:'Finished',context:{details:'hidden'}},
  ]}}
  service.workerSession=async()=>session
  const read=()=>{throw Error('Unexpected core lookup')}
  assert.deepEqual(await api.workerTestSession(service,sessionId,read),{id:sessionId,state:'Finished',result:'Failed',message:diagnostic,terminal:true})
  session.status='Warning';session.result='Warning';session.progressState.events.splice(0,2)
  assert.equal((await api.workerTestSession(service,sessionId,read)).message,'Secondary warning')
  session.sessionType='BackupVm'
  assert.equal((await api.workerTestSession(service,sessionId,read)).message,undefined)
  session.state='Error';session.result='None'
  const errorState=await api.workerTestSession(service,sessionId,read)
  assert.equal(errorState.result,'Failed');assert.equal(errorState.terminal,true)
})
test('worker deployment transport uses the source plug-in grant once, and never repeats an unconfirmed mutation',async()=>{
  const calls=[];const origin=new URL('https://vbr.example'),extensionId=uuid(9)
  const service=await openProxmoxService(origin,async()=>({data:[{type:'Proxmox',instanceId:extensionId,uri:'/extension/'+extensionId}]}),
    async()=>'web',async(url,method,headers,body)=>{
      calls.push([url.pathname+url.search,method,headers.Authorization,body])
      if(url.pathname==='/private-api/oauth2/vbr_extension')return {status:200,value:{access_token:'platform'}}
      return {status:500,value:null}
    },new AbortController().signal)
  await assert.rejects(service.createWorker({name:'example'},true),e=>e.uncertain===true)
  assert.equal(calls.length,2)
  assert.deepEqual(calls[1],['/extension/'+extensionId+'/api/v1/workers?startTestSession=true','POST','Bearer platform','{"name":"example"}'])
  await assert.rejects(service.testWorker(workerId),e=>e.uncertain===true)
  assert.deepEqual(calls[2],['/extension/'+extensionId+'/api/v1/workers/'+workerId+'/test','POST','Bearer platform',undefined])
})
test('list-only and changed-source access cannot read deployment options or submit mutations',async()=>{
  const {service,writes}=fixture()
  let explorer=true;service.clusters=async()=>{throw Error('Unexpected host lookup')}
  const original=Module._load, route=require.resolve('../app/api/vbr/proxmox/workers/route.ts')
  let GET,POST
  try {
    Module._load=function(name,parent,...args) {
      if(parent?.filename===route){
        if(name==='next/server')return {NextResponse:Response}
        if(name==='@/lib/server/vbr-read')return {withVbrRead:async(req,cb)=>Response.json(await cb(null,'VBR',null,{
          sourceKey,canUseExplorer:explorer,getRevision:async()=>'1.3-rev3',getExplorer:()=>({getProxmoxService:async()=>service})}))}
        if(name==='@/lib/server/kiosk-http')return {readBody:req=>req.json()}
        if(name.startsWith('@/lib/'))return require('../'+name.slice(2)+'.ts')
      }
      return original.call(this,name,parent,...args)
    }
    ;({GET,POST}=require(route))
  }finally{Module._load=original}
  const nextUrl=new URL('https://ui.example/api/vbr/proxmox/workers?list=1')
  const list=await (await GET({nextUrl})).json();assert.equal(list.workers[0].id,workerId);assert.equal(list.sourceKey,sourceKey)
  const post=key=>POST({nextUrl,headers:new Headers(),json:async()=>({action:'test',sourceKey:key,workerId})})
  assert.equal((await post('stale')).status,409)
  explorer=false;assert.equal((await post(sourceKey)).status,403)
  assert.equal(writes.length,0)
})
