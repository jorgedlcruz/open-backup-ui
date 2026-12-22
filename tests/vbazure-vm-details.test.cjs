// Open Backup UI v1.6.0
const {test,after}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {randomUUID}=require('node:crypto')
const ts=require('typescript')

require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,file)
const cwd=process.cwd(),scratch=fs.mkdtempSync(path.join(os.tmpdir(),'obu-vm-details-'))
after(()=>fs.rmSync(scratch,{recursive:true,force:true}))
const {vmDetails,rememberVmDetails,sessionVmDetails}=(()=>{
  process.chdir(scratch)
  try{return require('../lib/server/azure-vm-details.ts')}finally{process.chdir(cwd)}
})()

const source={name:'Source',region:{name:'Region A'},subscription:{name:'Source subscription'},size:'D2',
  resourceGroup:{name:'Source group'},virtualNetwork:{name:'Source VNet'},subnet:{name:'Default'},
  networkSecurityGroup:{name:'Source NSG'},availabilityZone:{name:'1'},diskSizeInGb:160,
  osDisk:{diskId:'private-disk'},dataDisks:[{diskId:'private-data'}],serviceAccountId:'private-account'}
const point={at:'2026-07-01T05:15:00.123Z',sizeBytes:1024,kind:'Backup'}
const context={object:{name:'Current',region:'Current region'},point,options:{snapshot:source}}
const draft={operation:'vm',mode:'new',name:'Wrong name',startVmAfterRestore:true}
const spec={body:{reason:'private-reason',startVmAfterRestore:false,toAlternative:{
  name:'Target',subscription:{name:'Target subscription'},resourceGroup:{name:'Target group'},
  region:{name:'Region B'},vmSizeName:'D4',virtualNetwork:{name:'Target VNet'},
  subnet:{name:'Target subnet'},networkSecurityGroup:{name:'Target NSG'},_links:{href:'private-link'},
}}}
const client={id:'appliance',historyScope:'history',scope:'private-credentials'}
const session={type:'RestoreVms',status:'Running',id:randomUUID()}
const directory=path.join(scratch,'data','azure-recovery','vm-details')
const {vmRuntime,observeVmRecovery}=require('../lib/server/azure-vm-runtime.ts')

test('VM runtime accepts one complete, matching Azure resource, including a historical subscription label',async()=>{
  const vm={name:'Web',subscription:'Billing',resourceGroup:'rg',region:'UK West'}
  const sub=randomUUID()
  const row={isDeleted:false,name:'web',subscriptionId:sub,subscriptionName:'Billing',regionName:'ukwest',resourceGroupName:'RG',
    privateIP:'10.1.0.1',publicIP:'203.0.113.7',azureId:'/subscriptions/'+sub+'/resourceGroups/RG/providers/Microsoft.Compute/virtualMachines/web'}
  const read=(results,extra={})=>vmRuntime({...client,request:async path=>{
    assert.match(path,/^\/api\/v10\/virtualMachines\?SearchPattern=Web&ExistsState=OnlyExists/)
    return Response.json({results,totalCount:results.length,...extra})
  }},vm)
  const result=await read([row,{...row,name:'web-copy'}])
  assert.deepEqual(result.privateIps.value,['10.1.0.1'])
  assert.deepEqual(result.publicIps.value,['203.0.113.7'])
  assert.equal(result.privateIps.via,'Veeam')
  assert.equal(result.powerState,undefined)
  for(const change of [{isDeleted:true},{resourceGroupName:'other'},{subscriptionName:'other'},{regionName:'ukus'},
    {name:'web-copy'},{azureId:row.azureId+'1'},{publicIP:'https://example.test',privateIP:'none'}]){
    assert.equal(await read([{...row,...change}]),undefined)
  }
  assert.equal(await read([row,row]),undefined)
  assert.equal(await read([row],{offset:2}),undefined)
  vm.subscriptionId=randomUUID()
  assert.equal(await read([row]),undefined)
  vm.subscriptionId=sub
  vm.subscription='Old label'
  assert.deepEqual((await read([row])).privateIps.value,['10.1.0.1'])
})

test('A missing Veeam IP preserves verified readings and cannot invent power from the startup option',async()=>{
  const observed=value=>({value,via:'Azure portal',at:'2026-10-18T04:00:00Z'})
  const runtime={publicIps:observed(['203.0.113.9']),privateIps:observed(['10.1.0.1']),powerState:observed('Running')}
  const vm={name:'Target',resourceGroup:'rg',subscription:'Archive',region:'West',runtime}
  const details={source:{name:'Source'},target:vm,startVmAfterRestore:false}
  const testClient={...client,request:async()=>Response.json({results:[{
    name:'Target',subscriptionId:'sub',subscriptionName:'Archive',resourceGroupName:'rg',regionName:'West',isDeleted:false,
    azureId:'/subscriptions/sub/resourceGroups/rg/providers/Microsoft.Compute/virtualMachines/Target',privateIP:'10.1.0.7',
  }]})}
  const active={...session,id:randomUUID()}
  await observeVmRecovery(testClient,active.id,details,false)
  assert.deepEqual(details.target.runtime,runtime)
  await observeVmRecovery(testClient,active.id,details,true)
  const saved=await sessionVmDetails(testClient,active)
  assert.equal(saved.startVmAfterRestore,false)
  assert.deepEqual(saved.target.runtime.powerState,observed('Running'))
  assert.deepEqual(saved.target.runtime.publicIps,observed(['203.0.113.9']))
  assert.deepEqual(saved.target.runtime.privateIps.value,['10.1.0.7'])
  assert.equal(saved.target.runtime.privateIps.via,'Veeam')
  assert.equal(saved.source.runtime,undefined)
  assert.deepEqual(await vmRuntime({...client,request:async()=>{throw Error('offline')}},vm),vm.runtime)
})

test('VM details compare the captured source with the resolved destination and keep point bytes separate from disk capacity',()=>{
  const d=vmDetails(context,draft,spec)
  assert.equal(d.source.name,'Source')
  assert.equal(d.source.region,'Region A')
  assert.equal(d.source.size,'D2')
  assert.equal(d.source.zone,'1')
  assert.equal(d.target.name,'Target')
  assert.equal(d.target.size,'D4')
  assert.equal(d.target.region,'Region B')
  assert.equal(d.target.subscription,'Target subscription')
  assert.equal(d.target.resourceGroup,'Target group')
  assert.equal(d.target.network,'Target VNet')
  assert.equal(d.target.subnet,'Target subnet')
  assert.equal(d.target.securityGroup,'Target NSG')
  assert.equal(d.target.zone,undefined)
  assert.equal(d.startVmAfterRestore,false)
  assert.equal(d.diskCount,2)
  assert.equal(d.diskSizeInGb,160)
  assert.equal(d.pointSizeBytes,1024)
  assert.equal(d.pointTime,point.at)
  assert.doesNotMatch(JSON.stringify(d),/private|Wrong/)
  const original=vmDetails(context,{...draft,mode:'original'},{body:{startVmAfterRestore:true}})
  assert.equal(original.target.name,'Current')
  assert.equal(original.target.region,'Current region')
  assert.equal(original.startVmAfterRestore,true)
  assert.equal(vmDetails(context,{...draft,operation:'disks'},spec),undefined)
})

test('Only display fields persist across credential rotation, scoped to appliance, principal and session',async()=>{
  const d=vmDetails(context,draft,spec)
  const existing=new Set(fs.existsSync(directory) ? fs.readdirSync(directory) : [])
  await rememberVmDetails(client,session.id,{...d,reason:'private-reason',source:{...d.source,token:'private-token'}})
  const [file]=fs.readdirSync(directory).filter(name=>!existing.has(name))
  assert.match(file,/^[a-f0-9]{64}\.json$/)
  assert.doesNotMatch(fs.readFileSync(path.join(directory,file),'utf8'),/private|token|reason/)
  let requests=0
  const rotated={...client,scope:'renewed',request:async()=>{requests++}}
  const stored=await sessionVmDetails(rotated,{...session,status:'Success'})
  assert.deepEqual(stored,JSON.parse(JSON.stringify(d)))
  assert.equal(requests,0)
  for(const changes of [{id:'another'},{historyScope:'different'}]){
    assert.equal((await sessionVmDetails({...rotated,...changes},session)).target.name,undefined)
  }
  assert.equal((await sessionVmDetails(rotated,{...session,id:randomUUID()})).target.name,undefined)
  assert.equal(await sessionVmDetails(rotated,{...session,type:'FileLevelRestore'}),undefined)
  assert.equal(await sessionVmDetails(rotated,{...session,id:'../other'}),undefined)
  assert.equal(requests,0)
})

test('Appliance metadata supplies external VM details without extra reads or disclosing account information',async()=>{
  let requests=0
  const info={sourceVmName:'From',restorePointCreatedDateUtc:point.at,initiator:'private',reason:'private',
    configParameters:{disks:[{}],virtualMachine:{name:'To',region:'West',vmSizeName:'D8',
      virtualNetworkName:'Net',virtualNetworkSubnetName:'Subnet',networkSecurityGroupName:'NSG'}}}
  const d=await sessionVmDetails({...client,request:async()=>{requests++}},
    {...session,id:randomUUID(),status:'Success',restoreJobInfo:info})
  assert.equal(requests,0)
  assert.equal(d.source.name,'From')
  assert.equal(d.target.name,'To')
  assert.equal(d.target.network,'Net')
  assert.equal(d.target.subnet,'Subnet')
  assert.equal(d.target.securityGroup,'NSG')
  assert.equal(d.diskCount,1)
  assert.equal(d.pointTime,point.at)
  assert.equal(d.mode,undefined)
  assert.doesNotMatch(JSON.stringify(d),/private/)
})

test('Session monitoring tolerates unavailable details and does not mistake a multi-VM restore for one VM',async()=>{
  const id=randomUUID()
  const row={name:'Copy',regionName:'Region B',resourceGroupName:'Group',initiator:'private'}
  let requested
  const load=async response=>sessionVmDetails({...client,request:async endpoint=>{
    requested=endpoint
    if(response instanceof Error)throw response
    return response
  }},{...session,id,status:'Success'})
  const detail=await load(Response.json({results:[row],totalCount:1,offset:0}))
  assert.equal(requested,'/api/v10/jobSessions/'+id+'/restoredItems?Offset=0&Limit=2')
  assert.equal(detail.target.name,'Copy')
  assert.equal(detail.target.region,'Region B')
  assert.equal(detail.target.resourceGroup,'Group')
  assert.equal(detail.source.name,undefined)
  assert.doesNotMatch(JSON.stringify(detail),/private/)
  for(const response of [new Error('network'),new Response(null,{status:404}),Response.json({results:[row,row]}),
    Response.json({totalCount:2,results:[row]}),Response.json({limit:1,results:[row]}),Response.json({results:[]})]){
    assert.equal((await load(response)).target.name,undefined)
  }
})

test('Recording details is best effort after an accepted restore',async t=>{
  t.mock.method(fs.promises,'writeFile',async()=>{throw Error('disk full')})
  await rememberVmDetails(client,randomUUID(),vmDetails(context,draft,spec))
  assert.ok(fs.readdirSync(directory).every(file=>file.endsWith('.json')))
})
