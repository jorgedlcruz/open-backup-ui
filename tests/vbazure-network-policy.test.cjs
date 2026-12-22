// Open Backup UI v1.6.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const ts=require('typescript'), fs=require('node:fs'), path=require('node:path')
const Module=require('node:module')
const {randomUUID}=require('node:crypto')
const {NextRequest}=require('next/server')

require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,file)

const {currentPolicy,networkOptions,updateBody}=require('../lib/vbazure/network-policy')
const accountId=randomUUID(),subscriptionId=randomUUID(),repository=randomUUID()
const notifications={notifyOnSuccess:true,recipient:'operator@example.test'}
const policy={id:randomUUID(),isEnabled:false,autoDiscoverSubscriptions:false,
  backupIntervalHours:1,retentionPeriodMonths:1,isScheduleConfigured:true,policyNotificationSettings:notifications,
  additionalProtectedResources:[],usn:0}

function read(route,params){
  switch(route){
    case '/api/v10/policy/vnet':return policy
    case '/api/v10/accounts/azure/service':
      assert.equal(params.Purpose,'VnetBackup')
      return {results:[{accountId,accountState:'Created',purposes:['VnetBackup']}]}
    case '/api/v10/cloudInfrastructure/subscriptions':
      assert.equal(params.AccountId,accountId)
      return {results:[{id:subscriptionId,status:'Active',availability:'Available'},
        {id:randomUUID(),status:'Disabled',availability:'NotAvailable'}]}
    case '/api/v10/repositories':
      return {results:[{id:repository,status:'Ready',storageTier:'Hot',repositoryType:'Backup'},
        {id:randomUUID(),status:'Ready',storageTier:'Archive',repositoryType:'Backup'}]}
    default:throw Error('Unexpected read')
  }
}

test('network updates preserve manual scope and notification settings when editing retention',async()=>{
  const previous=currentPolicy({...policy,autoDiscoverSubscriptions:true,targetRepositoryId:repository,
    additionalProtectedResources:[{azureAccount:{accountId},subscriptions:[{id:subscriptionId}]}],
    autoDiscoveredProtectedResources:[{azureAccount:{accountId},subscriptionsWithPolicies:[{subscription:{id:randomUUID()}}]}]})
  const payload=updateBody(previous,await networkOptions(read),{...previous.draft,period:'Weeks',keep:6})
  assert.deepEqual(payload,{isEnabled:false,autoDiscoverSubscriptions:true,targetRepositoryId:repository,
    additionalProtectedResources:[{accountId,subscriptionsIds:[subscriptionId]}],backupIntervalHours:1,
    retentionPeriodWeeks:6,policyNotificationSettings:notifications})
  assert.throws(()=>currentPolicy({...policy,retentionPeriodDays:2}),/incomplete/)
  assert.throws(()=>currentPolicy({...policy,additionalProtectedResources:[{}]}),/incomplete/)
})

test('the singleton requires review, unchanged appliance state, valid scope and settings before one write',async()=>{
  const calls=[]
  let invalidated=0
  const original=Module._load
  Module._load=function(id,...args){
    if(id==='@/lib/server/vbazure')return {
      azureClient:async()=>({id:'test',scope:'scope',name:'Example'}),
      AzureSourceError:class extends Error{},
      submitAzureVnetPolicy:async(client,body)=>{calls.push(body);return new Response(null,{status:204})}}
    if(id==='@/lib/vbazure/service')return {azureRead:()=>read,invalidateAzurePolicies:()=>invalidated++}
    return original.call(this,id.startsWith('@/')?path.resolve(__dirname,'..',id.slice(2)):id,...args)
  }
  let route
  try {route=require('../app/api/vbazure/network-policy/route')} finally {Module._load=original}
  const settings=await (await route.GET()).json()
  assert.equal(settings.available.length,1)
  assert.equal(settings.repositories.length,1)
  assert.ok(!JSON.stringify(settings).includes('operator@example.test'))
  const draft={...settings.draft,enabled:true,unit:'Minutes',every:15,repository,manual:[{accountId,subscriptionId}]}
  const submit=(patch={},origin='https://app.test')=>route.PUT(new NextRequest('https://app.test/api/vbazure/network-policy',{
    method:'PUT',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({reviewed:true,draft,source:'test',revision:settings.revision,...patch})}))
  assert.equal((await submit({},'https://different.test')).status,403)
  assert.equal((await submit({reviewed:false})).status,400)
  assert.equal((await submit({source:'other'})).status,409)
  for(const fields of [{every:4},{keep:13},{manual:[]},{manual:[...draft.manual,...draft.manual]},
    {manual:[{accountId,subscriptionId:randomUUID()}]},{repository:'unknown'},{policyNotificationSettings:{}}]){
    assert.equal((await submit({draft:{...draft,...fields}})).status,400)
  }
  assert.equal(calls.length,0)
  assert.equal((await submit()).status,200)
  assert.equal(calls[0].backupIntervalMinutes,15)
  assert.equal(invalidated,1)
  policy.usn++
  assert.equal((await submit()).status,409)
  assert.equal(calls.length,1)
})
