// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const { randomUUID } = require('node:crypto')
const ts = require('typescript')
const { NextRequest } = require('next/server')

require.extensions['.ts'] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,file)

// Only cookie, configuration, credentials and appliance network are simulated. Exercise the
// real application route, scoped client, native request mapper and one-use approval.
let site
function load() {
  const original = Module._load
  try {
    Module._load = function(name,parent,...args) {
      if (name === 'next/headers') return {cookies:async()=>({
        get:key=>key==='veeam_vbazure_source_id'?{value:site.source.id}:undefined,
      })}
      if (name === './config-store') return {
        configStore:{getAll:()=>[],getById:id=>site.source.id===id?site.source:undefined},
        vbrOrigin:s=>'https://'+s.host,
      }
      if (name === './token-manager') return {tokenManager:{
        getToken:async()=> 'appliance-token', peek:()=>null, refreshToken:async()=>{site.renewals++;return 'renewal'},
      }}
      return original.call(this,name.startsWith('@/')?path.join(__dirname,'..',name.slice(2)):name,parent,...args)
    }
    return require('../app/api/vbazure/policy-create/route.ts')
  } finally { Module._load = original }
}
const route = load()
const origin='https://app.example.test'
const endpoint=origin+'/api/vbazure/policy-create'
const classic='/policies/virtualMachines',sla='/policy/slaBased/virtualMachines'
const accountId=randomUUID(), repo=randomUUID(),slaId=randomUUID(),storageId=randomUUID()
const draft={kind:'classic',accountId,name:'VM backups',vmIds:['north','west'],enabled:false,
  snapshotHours:[1,12],snapshotsToKeep:14,backupHours:[4],repositoryId:repo,backupDays:30}
const slaDraft={kind:'sla',accountId,name:'VM SLA',vmIds:['north'],enabled:true,slaId,storageId}
const vm=(id,regionName)=>({id,name:'VM-'+id,regionName,regionDisplayName:regionName,
  tenantId:'tenant',subscriptionId:'subscription',subscriptionName:'Standard',resourceGroupName:'rg-'+regionName,
  privateIP:'private-detail',osType:'Windows',totalSizeInGB:64})

function appliance(t) {
  const state=site={
    source:{id:randomUUID(),platform:'vbazure',host:'appliance.example.test',protocol:'https',username:'test',password:'secret'},
    renewals:0,writes:[],quotes:[],id:randomUUID(),
    rows:{
      '/accounts/azure/service':[
        {accountId,name:'Default',tenantId:'tenant',purposes:['VirtualMachineBackup'],accountState:'Created',applicationId:'private-detail'},
        {accountId:'restore',name:'Restore',tenantId:'tenant',purposes:['VirtualMachineRestore']},
      ],
      '/cloudInfrastructure/regions':[{id:'north',name:'North'},{id:'west',name:'West'}],
      '/virtualMachines':[vm('north','north'),vm('west','west'),vm('owned','west'),
        {...vm('other','west'),tenantId:'different'}, {...vm('deleted','west'),isDeleted:true}],
      [classic]:[{id:randomUUID(),name:'Existing',priority:1}],
      [sla]:[],
      [classic+'/protectedItems']:[{resourceId:'owned'}],
      [sla+'/protectedItems']:[],
      '/repositories':[{id:repo,name:'Hot',status:'Ready',repositoryType:'Backup',storageTier:'Hot'},
        {id:'other',name:'Read only',status:'ReadOnly',storageTier:'Hot',repositoryType:'Backup'}],
      '/policyTemplates/slaTemplate':[{id:slaId,name:'Gold',slaConfiguration:{
        backup:{daily:{scheduleEnabled:true,storeFor:14}},threshold:{metTargetAbove:97},
      }}],
      '/policyTemplates/storageTemplate':[{id:storageId,name:'Gold storage',
        storageConfiguration:{backupRepository:{defaultRepositoryId:repo}}}],
    },
  }
  const old=global.fetch
  t.after(()=>{global.fetch=old})
  global.fetch=async(input,init)=>{
    const url=new URL(input)
    const route=url.pathname.slice('/api/v10'.length)
    assert.equal(url.origin,'https://appliance.example.test')
    assert.equal(init.headers.Authorization,'Bearer appliance-token')
    if (init.method==='POST') {
      const body=JSON.parse(init.body)
      if (route.endsWith('/estimateCost')) {
        state.quotes.push({route,body})
        if (state.estimate) return state.estimate()
        const results=body.selectedItems.virtualMachines.map(v=>({protectedItemHashId:v.id}))
        return Response.json({results,totalCount:results.length,metadata:{
          currencyIsoCode:'USD',totals:{totalCosts:{pricePerMonth:{type:'Valid',value:12.34}}},
        }})
      }
      state.writes.push({route,body})
      return state.submit?.()??Response.json({id:state.id,name:body.name},{status:201})
    }
    assert.equal(init.method,'GET')
    if (route==='/system/time') return Response.json({timeZone:'Etc/UTC'})
    if (route==='/virtualMachines') {
      assert.equal(url.searchParams.get('ServiceAccountId'),accountId)
      assert.equal(url.searchParams.get('TenantId'),'tenant')
      assert.equal(url.searchParams.get('ExistsState'),'OnlyExists')
    }
    const items=state.rows[route]
    assert.ok(items,route)
    // The appliance may return smaller pages than requested.
    const offset=Number(url.searchParams.get('Offset'))
    return Response.json({results:items.slice(offset,offset+2),offset,limit:2,totalCount:items.length})
  }
  return state
}
async function get(params={}) {
  const res=await route.GET(new NextRequest(endpoint+'?'+new URLSearchParams({source:site.source.id,...params})))
  return {status:res.status,body:await res.json()}
}
async function post(body,headers={}) {
  const res=await route.POST(new NextRequest(endpoint,{method:'POST',headers:{origin,'content-type':'application/json',...headers},
    body:JSON.stringify({source:site.source.id,...body})}))
  return {status:res.status,body:await res.json()}
}
const review=(draft)=>post({action:'review',draft})
const create=(draft,token)=>post({action:'create',draft,token})

test('VM search includes unprotected machines, scopes by account and marks higher priority per policy type', async t=>{
  const fixture=appliance(t)
  const options=await get()
  assert.equal(options.status,200)
  assert.equal(options.body.timeZone,'Etc/UTC')
  assert.equal(options.body.accounts.length,1)
  assert.equal(options.body.repositories.length,1)
  assert.equal(options.body.repositories[0].tier,'Hot')
  assert.equal(options.body.slas[0].target,97)
  assert.equal(options.body.slas[0].requiresStorage,true)
  const selected=await get({account:accountId,kind:'classic',q:'RG-west',limit:'1'})
  assert.equal(selected.status,200)
  assert.equal(selected.body.total,2)
  assert.equal(selected.body.items[0].id,'owned')
  assert.match(selected.body.items[0].disabledReason,/priority/)
  const also=await get({account:accountId,kind:'sla',region:'west',limit:'1'})
  assert.equal(also.body.items[0].disabledReason,undefined)
  const next=await get({account:accountId,offset:'1',q:'west'})
  assert.equal(next.body.items[0].id,'west')
  assert.doesNotMatch(JSON.stringify([options,selected,next]),/private-detail|secret|appliance-token/)
  assert.equal((await get({account:'restore'})).status,409)
  assert.equal((await get({source:'other'})).status,409)
  assert.equal(fixture.writes.length,0)
})

for (const input of [draft,slaDraft]) test('native estimate, explicit creation and replay prevention for '+input.kind,async t=>{
  const fixture=appliance(t)
  const path=input.kind==='classic'?classic:sla
  const result=await review(input)
  assert.equal(result.status,200)
  assert.equal(result.body.monthlyUsd,12.34)
  assert.deepEqual(fixture.writes,[])
  assert.equal(fixture.quotes[0].route,path+'/estimateCost')
  const out=await Promise.all([create(input,result.body.token),create(input,result.body.token)])
  assert.deepEqual(out.map(r=>r.status).sort(),[201,409])
  assert.deepEqual(out.find(r=>r.status===201).body,{id:fixture.id,name:input.name})
  assert.equal(fixture.writes.length,1)
  const [{route,body}]=fixture.writes
  assert.equal(route,path)
  assert.equal(body.isEnabled,input.enabled)
  assert.equal(body.backupType,'SelectedItems')
  assert.equal(body.tenantId,'tenant')
  assert.deepEqual(body.selectedItems,{virtualMachines:input.vmIds.map(id=>({id}))})
  assert.deepEqual(body.regions,input.vmIds.map(regionId=>({regionId})))
  assert.equal(body.priority,undefined)
  assert.deepEqual({...body,priority:input.kind==='classic'?2:1},fixture.quotes[0].body)
  if (input.kind==='classic') {
    assert.equal(body.slaPolicyTemplateId,undefined)
    assert.deepEqual(body.dailySchedule.snapshotSchedule,{hours:[1,12],snapshotsToKeep:14})
    assert.equal(body.dailySchedule.backupSchedule.targetRepositoryId,repo)
    assert.deepEqual(body.dailySchedule.backupSchedule.retention,{retentionDurationType:'Days',timeRetentionDuration:30})
  } else {
    assert.equal(body.dailySchedule,undefined)
    assert.equal(body.slaPolicyTemplateId,slaId)
    assert.equal(body.storagePolicyTemplateId,storageId)
    assert.equal(body.slaPolicyNotificationSettings.enableNotifications,false)
  }
})

test('classic snapshots and backups work independently and snapshot-only SLAs omit storage',async t=>{
  const fixture=appliance(t)
  const selection={kind:'classic',accountId,name:'Weekday',vmIds:['west'],enabled:false,weekdaysOnly:true}
  assert.equal((await review({...selection,snapshotHours:[0],snapshotsToKeep:7})).status,200)
  assert.equal(fixture.quotes[0].body.dailySchedule.dailyType,'WeekDays')
  assert.equal(fixture.quotes[0].body.dailySchedule.backupSchedule,undefined)
  assert.equal((await review({...selection,backupHours:[0],backupDays:7,repositoryId:repo})).status,200)
  assert.equal(fixture.quotes[1].body.dailySchedule.snapshotSchedule,undefined)
  fixture.rows['/policyTemplates/slaTemplate'][0].slaConfiguration={snapshot:{daily:{scheduleEnabled:true}}}
  assert.equal((await review({...slaDraft,storageId:undefined})).status,200)
  assert.equal(fixture.quotes[2].body.storagePolicyTemplateId,undefined)
})

test('reject invalid scope, substitutions and cross-origin requests before any mutation',async t=>{
  const fixture=appliance(t)
  for(const mutation of [{vmIds:[]},{vmIds:['north','north']},{vmIds:['other']},{vmIds:['owned']},{vmIds:['deleted']},
    {snapshotHours:[24]},{snapshotHours:[0,0]},{accountId:'restore'},{name:'existing'},{repositoryId:'other'},
    {backupType:'AllSubscriptions'},{regions:[]},{tenantId:'other'},{path:'/any'}]) {
    assert.ok((await review({...draft,...mutation})).status>=400)
  }
  assert.equal((await post({action:'review',source:'other',draft})).status,409)
  assert.equal((await post({action:'review',draft},{origin:'https://another.example.test'})).status,403)
  assert.equal((await post({action:'review',draft},{'content-type':'text/plain'})).status,415)
  assert.equal((await create(draft,randomUUID())).status,409)
  assert.equal((await review({...slaDraft,storageId:'unavailable'})).status,409)
  assert.equal(fixture.writes.length,0)
  assert.equal(fixture.quotes.length,0)
})

test('review binds selection, service account connection and current SLA settings',async t=>{
  const fixture=appliance(t)
  const {body}=await review(slaDraft)
  assert.equal((await create({...slaDraft,enabled:false},body.token)).status,409)
  fixture.source.password='rotated'
  assert.equal((await create(slaDraft,body.token)).status,409)
  const another=await review(slaDraft)
  fixture.rows['/policyTemplates/slaTemplate'][0].slaConfiguration.backup.daily.storeFor=40
  assert.equal((await create(slaDraft,another.body.token)).status,409)
  assert.equal(fixture.writes.length,0)
})

test('expired reviews cannot issue a create',async t=>{
  const fixture=appliance(t)
  const {body}=await review(draft)
  t.mock.method(Date,'now',()=>Date.parse(body.expiresAt)+1)
  assert.equal((await create(draft,body.token)).status,409)
  assert.equal(fixture.writes.length,0)
})

test('v10 may return just the required policy fields on creation',async t=>{
  const fixture=appliance(t)
  const {body}=await review(draft)
  fixture.submit=()=>Response.json({id:fixture.id,serviceAccountId:accountId,isBackupConfigured:true},{status:201})
  assert.deepEqual(await create(draft,body.token),{status:201,body:{id:fixture.id,name:draft.name}})
})

test('a lost create response consumes the approval without retrying',async t=>{
  const fixture=appliance(t)
  const {body}=await review(draft)
  fixture.submit=()=>{throw new Error('upstream timeout')}
  const response=await create(draft,body.token)
  assert.equal(response.status,502)
  assert.equal(response.body.uncertain,true)
  assert.equal((await create(draft,body.token)).status,409)
  assert.equal(fixture.writes.length,1)
})

test('incomplete and invalid estimates cannot authorize silent omissions or leak appliance data',async t=>{
  const fixture=appliance(t)
  fixture.estimate=()=>Response.json({results:[{protectedItemHashId:'north'}]})
  assert.equal((await review(draft)).status,409)
  fixture.estimate=()=>Response.json({errors:{schedule:['private-detail']}},{status:400})
  const response=await review(draft)
  assert.equal(response.status,400)
  assert.doesNotMatch(JSON.stringify(response),/private-detail/)
  assert.equal(fixture.writes.length,0)
})

for (const status of [401,500,201]) test('no silent retry of unconfirmed create HTTP '+status,async t=>{
  const fixture=appliance(t)
  const {body}=await review(draft)
  fixture.submit=()=>Response.json({detail:'private-detail'},{status})
  const response=await create(draft,body.token)
  assert.equal(response.status,status===401?401:502)
  assert.equal(response.body.uncertain,status!==401)
  assert.doesNotMatch(JSON.stringify(response),/private-detail/)
  assert.equal((await create(draft,body.token)).status,409)
  assert.equal(fixture.writes.length,1)
  assert.equal(fixture.renewals,0)
})
