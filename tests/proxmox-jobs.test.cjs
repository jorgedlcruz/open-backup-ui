// Open Backup UI v1.5.0
const {test}=require('node:test')
const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript')
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file)
const api=require('../lib/job-builder/proxmox.ts')
const {VbrRecoveryError}=require('../lib/recovery/error.ts')
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const clusterId=uuid(1),repoId=uuid(2),credId=uuid(3),jobId=uuid(4),vmId=uuid(5)+':103'
function fixture() {
  const calls=[],native={mode:'Backup',repositoryId:repoId,retentionSettings:{type:'Days',daysToKeep:7},
    scheduleSettings:{enabled:false,type:'Weekly',weekly:{startTime:'22:00',configuredDays:'EveryDay',selectedDays:['Saturday']},periodic:{interval:1,mode:'EveryHour'},automaticRetry:true,retryCount:3,retryTimeDelay:10},
    gfsSettings:{enabled:false,weekly:{enabled:false,weeklyRetention:1,day:'Sunday'},monthly:{enabled:false,monthlyRetention:1,week:'First'},yearly:{enabled:false,yearlyRetention:1,month:'January'}},
    activeFullSettings:{enabled:false},syntheticFullSettings:{enabled:true,weekly:{selectedDays:['Saturday']}},deletedVmRetention:{enabled:false,days:14},
    guestProcessingSettings:{enabled:false},compression:'Lz4'}
  const vm={id:vmId,type:'VirtualMachine',name:'VM 103',clusterId,subClusterId:uuid(9),size:1000,hasPermissions:true,isAccessible:true}
  const cluster={id:clusterId,type:'Cluster',name:'Cluster A',clusterId,hasPermissions:true,isAccessible:true}
  const objects=[cluster,vm,{...vm,id:'restricted',hasPermissions:false},{...vm,id:'unreachable',isAccessible:false}]
  const service={jobDefaults:async()=>native,clusters:async()=>[cluster],
    inventory:async(offset)=>({offset,totalCount:objects.length,results:objects.slice(offset,offset+2)}),
    validateJobName:async()=>({isNameUnique:true,isValid:true}),
    createJob:async payload=>{calls.push(payload);return {id:jobId}}}
  const send=async(path,opts)=>{
    if(path.startsWith('/private-api/v1/repositories?')) {
      const args=new URL(path,'https://test').searchParams
      assert.equal(args.get('excludeNoDirectBackup'),'true')
      assert.equal(args.get('excludeExtents'),'true')
      assert.equal(args.get('readOnlyFilter'),'false')
      return {data:[{id:repoId,name:'Target',isOnline:true},{id:uuid(7),name:'Archived',isReadOnly:true}]}
    }
    assert.equal(path,'/private-api/v1/jobs/validation/pluginPlatformStorage')
    assert.deepEqual(opts,{method:'POST',body:{backupRepositoryId:repoId}})
    return {result:'Success'}
  }
  const read=async()=>({data:[{id:uuid(8),uniqueId:credId,username:'qa',type:'Standard',password:'hidden'}]})
  return {access:{service,send,read},objects,native,calls}
}
async function draft(access,overrides={}) {
  const options=await api.proxmoxJobOptions(access)
  return api.proxmoxJobRequest.parse({...options.defaults,name:'Manual VM job',description:'Fixture',sourceKey:'source',action:'create',includes:[{clusterId,id:vmId}],...overrides})
}
test('Proxmox setup projects source-owned options and creates an unscheduled job for one verified VM',async()=>{
  const {access,calls,native}=fixture(),options=await api.proxmoxJobOptions(access)
  assert.deepEqual(options.repositories,[{id:repoId,name:'Target'}])
  assert.ok(!JSON.stringify(options.credentials).includes('hidden'))
  assert.equal(options.defaults.schedule.mode,'manual')
  const visible=await api.proxmoxObjects(access.service,new Set([clusterId]))
  assert.deepEqual(visible.map(r=>r.id),[clusterId,vmId])
  const input=await draft(access)
  assert.deepEqual(await api.submitProxmoxJob({...input,action:'validate'},access),{valid:true})
  assert.equal(calls.length,0)
  assert.deepEqual(await api.submitProxmoxJob(input,access),{id:jobId,name:input.name})
  assert.deepEqual(calls[0].includes.objects,[{type:'VirtualMachine',id:vmId,name:'VM 103',clusterId,subClusterId:uuid(9)}])
  assert.deepEqual(calls[0].excludes,{objects:[]})
  assert.deepEqual(calls[0].syntheticFullSettings,native.syntheticFullSettings)
  assert.equal(calls[0].scheduleSettings.enabled,false)
  assert.equal(calls.length,1)
})
test('a dynamic cluster remains one object, with source-specific guest, indexing, GFS and schedule settings',async()=>{
  const {access,calls}=fixture()
  const input=await draft(access,{includes:[{type:'Cluster',clusterId,id:clusterId}],
    guest:{applicationAware:true,indexing:true,credentialId:credId},maintenance:{enabled:true,days:20},
    retention:{retentionDays:30,gfsWeeks:4,gfsMonths:12,gfsYears:1}})
  input.schedule={...input.schedule,mode:'daily',time:'05:30',days:['monday','thursday']}
  await api.submitProxmoxJob(input,access)
  const job=calls[0],obj=job.includes.objects[0],guest=job.guestProcessingSettings
  assert.equal(job.includes.objects.length,1)
  assert.deepEqual([obj.type,obj.id],['Cluster',clusterId])
  assert.equal(guest.credentials.credentialsType,'Standard')
  assert.equal(guest.credentials.credentialsId,credId)
  assert.deepEqual(guest.applicationAwareProcessing.settings[0].object,obj)
  assert.equal(guest.applicationAwareProcessing.settings[0].applicationAwareProcessingMode,'RequireSuccess')
  assert.equal(guest.indexingSettings.settings[0].linuxIndexingSettings.type,'IndexAllExcept')
  assert.deepEqual(job.deletedVmRetention,input.maintenance)
  assert.deepEqual(job.gfsSettings.weekly,{enabled:true,weeklyRetention:4,day:'Sunday'})
  assert.deepEqual(job.retentionSettings,{type:'Days',daysToKeep:30})
  assert.deepEqual(job.scheduleSettings.weekly,{startTime:'05:30',configuredDays:'SelectedDays',selectedDays:['Monday','Thursday']})
})
test('changed scope, invalid targets, denied guest credentials, unsafe GFS and duplicate names cannot submit',async()=>{
  const {access,calls,native}=fixture(),input=await draft(access)
  for(const change of [{includes:[{clusterId,id:'restricted',type:'VirtualMachine'}]},{repositoryId:uuid(7)},
    {guest:{applicationAware:true,indexing:false,credentialId:uuid(29)}}]) {
    await assert.rejects(api.submitProxmoxJob({...input,...change},access),e=>e instanceof VbrRecoveryError && e.status===400)
  }
  assert.equal(api.proxmoxJobRequest.safeParse({...input,name:'x'.repeat(41)}).success,false)
  assert.equal(api.proxmoxJobRequest.safeParse({...input,includes:[...input.includes,{clusterId,id:clusterId,type:'Cluster'}]}).success,false)
  native.syntheticFullSettings.enabled=false
  await assert.rejects(api.submitProxmoxJob({...input,retention:{...input.retention,gfsWeeks:1}},access),/full backup schedule/)
  access.service.validateJobName=async()=>({isValid:true,isNameUnique:false})
  await assert.rejects(api.submitProxmoxJob(input,access),/unique/)
  assert.equal(calls.length,0)
})
test('a missing job ID produces an unconfirmed result after submission',async()=>{
  const {access}=fixture(),input=await draft(access)
  access.service.createJob=async()=>({sessionId:jobId})
  await assert.rejects(api.submitProxmoxJob(input,access),e=>e.status===502 && e.uncertain===true)
})
test('users who cannot list guest credentials can still create a job with guest processing disabled',async()=>{
  const {TopologyRequestError}=require('../lib/topology/load.ts')
  const {access,calls}=fixture()
  access.read=async()=>{throw new TopologyRequestError('Credentials permission denied.',403)}
  assert.deepEqual((await api.proxmoxJobOptions(access)).credentials,[])
  const input=await draft(access)
  await api.submitProxmoxJob(input,access)
  assert.equal(calls.length,1)
  await assert.rejects(api.submitProxmoxJob({...input,guest:{applicationAware:true,indexing:false,credentialId:credId}},access),error=>error.status===403)
  assert.equal(calls.length,1)
  access.read=async()=>{throw new TopologyRequestError('Session expired.',401)}
  await assert.rejects(api.proxmoxJobOptions(access),error=>error.status===401)
})
test('the job route binds validation and creation to the selected VBR source and its web account',async()=>{
  const {access,calls}=fixture(),input=await draft(access),endpoint='https://oui.example/api/vbr/job-builder/proxmox'
  const ctx={sourceKey:'source',canUseExplorer:true,getRevision:async()=>'1.3-rev3',
    getExplorer:()=>({send:access.send,getProxmoxService:async()=>access.service})}
  const deps={'next/server':{NextResponse:Response},zod:require('zod'),'@/lib/job-builder/proxmox':api,'@/lib/recovery/error':{VbrRecoveryError},
    '@/lib/server/kiosk-http':{readBody:req=>req.json()},'@/lib/server/request-origin':require('../lib/server/request-origin.ts'),
    '@/lib/server/vbr-read':{withVbrRead:async(req,fn)=>Response.json(await fn(access.read,'Selected server',null,ctx))}}
  const code=ts.transpileModule(fs.readFileSync(require.resolve('../app/api/vbr/job-builder/proxmox/route.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const handlers={}
  require('node:vm').runInNewContext(code,{exports:handlers,require:name=>deps[name],Set,URL})
  const get=(params='')=>handlers.GET({nextUrl:new URL(endpoint+params)})
  const post=(body,origin='https://oui.example')=>{
    const req=new Request(endpoint,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)})
    return handlers.POST(Object.assign(req,{nextUrl:new URL(endpoint)}))
  }
  assert.equal((await (await get()).json()).sourceName,'Selected server')
  assert.equal((await get('?cluster='+clusterId+'&sourceKey=changed')).status,409)
  assert.equal((await (await get('?cluster='+clusterId+'&sourceKey=source')).json()).vms.length,1)
  assert.equal((await post(input,'https://other.example')).status,403)
  assert.equal((await post({...input,sourceKey:'changed'})).status,409)
  ctx.canUseExplorer=false
  assert.equal((await post(input)).status,403)
  assert.equal(calls.length,0)
  ctx.canUseExplorer=true
  assert.equal((await post({...input,action:'validate'})).status,200)
  assert.equal(calls.length,0)
  const accepted=await post(input)
  assert.equal(accepted.status,201)
  assert.equal((await accepted.json()).id,jobId)
  assert.equal(calls.length,1)
})
