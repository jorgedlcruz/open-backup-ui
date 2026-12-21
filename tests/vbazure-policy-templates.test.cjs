// Open Backup UI v1.6.0
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const Module=require('node:module')
const ts=require('typescript')
const {NextRequest}=require('next/server')

require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText,file)
const {templateRow,placementOptions,listTemplates,templateAssignments}=require('../lib/vbazure/policy-templates.ts')
const {templateInput,templateBody}=require('../lib/vbazure/policy-templates-create.ts')
const backup='12345678-1234-1234-1234-123456789012'
const archive='12345678-1234-1234-1234-123456789013'
const id='12345678-1234-1234-1234-123456789014'
const sla={kind:'sla',name:'Daily',description:'',met:97,missed:0,cbt:true,
  snapshot:{interval:24,unit:'Hour',days:7},backup:{interval:1,unit:'Hour',days:14}}
const profile={kind:'storage',name:'Two targets',description:'',
  backup:{repository:backup,mappings:[{region:'region-resource-ukwest',repository:backup}]},
  archive:{repository:archive,mappings:[]}}
const source='ds-primary'
const request=draft=>({source,confirmed:true,draft})

test('native VM SLA schedules round-trip through the public template inventory',()=>{
  const body=templateBody(templateInput.parse(request(sla)).draft)
  const {snapshot,backup,threshold}=body.slaConfiguration
  assert.deepEqual(snapshot.daily,{scheduleEnabled:true,createEvery:24,createUnit:'Hour',storeFor:7,storeForUnit:'Day'})
  assert.equal(backup.daily.storeFor,14)
  assert.equal(backup.changeBlockTrackingEnabled,true)
  assert.equal(backup.archive.scheduleEnabled,false)
  assert.deepEqual(threshold,{metTargetAbove:97,missedTargetBelow:0})
  const row=templateRow({id,...body,assignedPolicies:0,_links:{token:'private'}},'sla')
  assert.equal(row.assigned,false)
  assert.deepEqual(row.protection,['Snapshot','Backup'])
  assert.equal(row.schedules.length,2)
  assert.equal(row.met,97)
  const withArchive=templateBody({...sla,archiveMonths:12})
  assert.deepEqual(templateRow({id,...withArchive},'sla').protection,['Snapshot','Backup','Archive'])
  assert.ok(!JSON.stringify(row).includes('private'))
})
test('SLA timing ignores inactive dates and weekdays on monthly and archive rules',()=>{
  const schedule=(monthlyType,period='monthly')=>templateRow({
    id,name:'Example',slaConfiguration:{backup:{[period]:{
      scheduleEnabled:true,monthlyType,exactDay:12,dayOfWeek:'Friday',
    }}},
  },'sla').schedules[0]
  for(const rule of ['FirstDay','LastDay']) {
    assert.equal(schedule(rule).date,undefined)
    assert.deepEqual(schedule(rule).days,[])
    assert.equal(schedule(rule,'archive').date,undefined)
  }
  assert.equal(schedule('SelectedDay').date,12)
  assert.deepEqual(schedule('SelectedDay').days,[])
  assert.equal(schedule('Second').date,undefined)
  assert.deepEqual(schedule('Second').days,['Friday'])
})

test('template validation rejects unexpected fields, missing targets, invalid thresholds and duplicate overrides',()=>{
  for(const draft of [
    {...sla,name:' '},{...sla,met:80,missed:80},{...sla,cbt:undefined},{...sla,backup:{...sla.backup,interval:5}},
    {...sla,backup:undefined,archiveMonths:12},{...sla,snapshot:undefined,backup:undefined,cbt:false},
    {...sla,backup:{...sla.backup,unit:'Minute',interval:15}},{...sla,runNow:true},
    {...profile,backup:{repository:backup,mappings:[...profile.backup.mappings,...profile.backup.mappings]}},
    {...profile,archive:{repository:'bad-id',mappings:[]}},
  ]) assert.equal(templateInput.safeParse(request(draft)).success,false)
  assert.equal(templateInput.safeParse(request({...sla,backup:undefined,cbt:false})).success,true)
  assert.equal(templateInput.safeParse(request({...sla,snapshot:undefined})).success,true)
})
test('storage selection matches current repository tiers, ownership and region resource IDs without exposing secrets',async()=>{
  const options=await placementOptions(async url=>({results:url.endsWith('regions')
    ? [{name:'UK West',resourceId:'region-resource-ukwest',id:'ukwest'}]
    : [
      {id:backup,name:'Daily',storageTier:'Hot',status:'Ready',hint:'private'},
      {id:archive,name:'Cold storage',storageTier:'Archive',status:'Ready'},
      {id,name:'Foreign',status:'Ready',storageTier:'Hot',repositoryOwnership:{hasAnotherOwner:true}},
      {id,name:'Offline',status:'Failed',storageTier:'Cool'},
    ]}))
  assert.equal(options.repositories.length,2)
  assert.ok(!JSON.stringify(options).includes('private'))
  const body=templateBody(templateInput.parse(request(profile)).draft,options)
  assert.deepEqual(body.storageConfiguration.backupRepository.items,[{regionResourceId:'region-resource-ukwest',repositoryId:backup}])
  assert.equal(body.storageConfiguration.archiveRepository.defaultRepositoryId,archive)
  assert.equal(templateBody({...profile,archive:profile.backup},options),undefined)
  assert.equal(templateBody(profile,{...options,regions:[]}),undefined)
  assert.equal(templateBody(profile,{...options,repositories:[]}),undefined)
})
test('inventory follows native page caps and reads assigned policies only from the selected template',async()=>{
  const page=await listTemplates(async (url,{Offset})=>{
    assert.equal(url,'/api/v10/policyTemplates/storageTemplate')
    return {offset:Offset,totalCount:2,limit:1,results:[{id:Offset?backup:id,name:'Storage '+Offset,isAssigned:!!Offset}]}
  },'storage')
  assert.equal(page.complete,true)
  assert.deepEqual(page.templates.map(t=>t.assigned),[false,true])
  const assigned=await templateAssignments(async url=>{
    assert.equal(url,'/api/v10/policyTemplates/slaTemplate/'+id+'/assignedProtectionPolicies')
    return {results:[{protectionPolicyId:archive,protectionPolicyName:'Customer VMs'}]}
  },'sla',id)
  assert.deepEqual(assigned.policies,[{id:archive,name:'Customer VMs'}])
  await assert.rejects(templateAssignments(()=>assert.fail(),'sla','../../jobSessions'))
})

test('template POST checks origin, source, confirmation and duplicates and never retries unknown native outcomes',async()=>{
  const calls=[]
  let ambiguous=false,duplicate=false
  const original=Module._load
  let route
  try {
    Module._load=function(name,parent,...rest){
      if(name==='@/lib/server/vbazure')return {
        AzureSourceError:class extends Error{},
        azureClient:async()=>({id:source,scope:'scope'}),
        submitAzureTemplate:async (client,kind,body)=>{
          calls.push([kind,body])
          if(ambiguous)throw Error('private details')
          return Response.json({...body,id},{status:201})
        },
      }
      if(name==='@/lib/vbazure/service')return {azureRead:()=>async()=>({results:duplicate?[{name:sla.name,id}]:[]})}
      return original.call(this,name.startsWith('@/')?path.resolve(__dirname,'..',name.slice(2)):name,parent,...rest)
    }
    route=require('../app/api/vbazure/policy-templates/route.ts')
  } finally { Module._load=original }
  const url='http://localhost:3136'
  const post=(input,origin=url)=>route.POST(new NextRequest(url+'/api/vbazure/policy-templates',{
    method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(input),
  }))
  assert.equal((await post(request(sla),'https://foreign.example')).status,403)
  assert.equal((await post({...request(sla),source:'another'})).status,409)
  assert.equal((await post({...request(sla),confirmed:false})).status,400)
  duplicate=true
  assert.equal((await post(request(sla))).status,409)
  assert.equal(calls.length,0)
  duplicate=false
  assert.equal((await post(request(sla))).status,201)
  assert.equal(calls.length,1)
  assert.equal(calls[0][0],'sla')
  ambiguous=true
  const result=await post(request(sla))
  assert.equal(result.status,502)
  assert.equal((await result.json()).uncertain,true)
  assert.equal(calls.length,2)
})
