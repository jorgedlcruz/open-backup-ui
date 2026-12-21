// Open Backup UI v1.6.0
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const { randomUUID } = require('node:crypto')
const { EventEmitter } = require('node:events')
const tls = require('node:tls')
const ts = require('typescript')
const { NextRequest } = require('next/server')

require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file)

test('file recovery keeps polling on transient errors and stops on terminal, saved or inaccessible sessions', () => {
  const { recoveryPollDelay, mountMinutes } = require('../lib/vbazure/recovery.ts')
  const active = { status:'running', started:'2026-12-21T20:03:00Z', fileSession:{active:true,ready:false},
    log:[{status:'success',at:'2026-12-21T20:03:00Z'}, {status:'running',at:'2026-12-21T20:04:00Z'}] }
  const now = Date.parse('2026-12-21T20:12:00Z')
  assert.equal(mountMinutes(active,now),8)
  assert.equal(mountMinutes({...active,fileSession:{active:true,ready:true}},now),undefined)
  assert.equal(mountMinutes({...active,ended:'2026-12-21T20:09:00Z'},now),undefined)
  assert.equal(recoveryPollDelay(active),6000)
  assert.equal(recoveryPollDelay({...active,fileSession:{stopping:true}}),2500)
  assert.equal(recoveryPollDelay({...active,saved:true}),undefined)
  assert.equal(recoveryPollDelay({...active,status:'failed'}),undefined)
  for(const status of [401,403,404,410]) assert.equal(recoveryPollDelay(undefined,{kind:'response',status}),undefined)
  assert.equal(recoveryPollDelay(undefined,{kind:'access',status:0}),undefined)
  assert.equal(recoveryPollDelay(undefined,{kind:'network',status:0}),15000)
  assert.equal(recoveryPollDelay(undefined,{kind:'response',status:502}),15000)
  assert.equal(recoveryPollDelay(undefined,{kind:'response',status:429}),60000)
})

test('translated recovery events preserve VM and worker identifiers and unknown upstream messages', () => {
  const { fileEvent, mountTimeout, azureMessage } = require('../lib/vbazure/recovery-messages.ts')
  const { translate } = require('../lib/i18n/model.ts')
  const timeout = 'Mounting restore point failed. Error: Timeout has expired: 300000 milliseconds.'
  assert.equal(mountTimeout(timeout),'300000')
  assert.equal(mountTimeout('Mounting restore point'),undefined)
  const trace = randomUUID()
  const request = 'Azure rejected this recovery request (HTTP 400). Check the restore point, account and destination settings. Veeam reference '+trace+'.'
  for(const file of fs.readdirSync(path.join(__dirname,'../lib/i18n/messages')).filter(f=>f.endsWith('.json'))) {
    const messages = require('../lib/i18n/messages/'+file)
    const t = (key, params) => translate(messages,key,params)
    assert.match(fileEvent(t, timeout), /300000/)
    assert.ok(fileEvent(t,'Starting File-level Recovery for {worker}').includes('{worker}'))
    assert.ok(fileEvent(t,'Using worker VBA-001 for restore').includes('VBA-001'))
    assert.equal(fileEvent(t,'Home'),'Home')
    const result = azureMessage(t,request)
    assert.ok(result.includes('400') && result.includes(trace))
    if (file !== 'en.json') assert.ok(!result.includes('Check the restore point, account'), file)
  }
})

// Exercise the actual route, credential-scoped Azure transport, inventory,
// point verification, native spec builder and durable reservation. Only
// application configuration, cookies, OAuth and network I/O are simulated.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'obu-azure-recovery-'))
after(()=>fs.rmSync(scratch,{recursive:true,force:true}))
const point = '18266379-cbc2-4ddd-80bf-c392dd60d9ca'
const session = '6b2ae3f9-173c-409e-b270-efbd4f5f0280'
const serviceAccountId = '530f2592-ceda-43d3-9194-e1f78294b67c'
const object = 'virtualMachines:west-vm'
const draft = {operation:'vm',mode:'original',reason:'Test the selected recovery point',serviceAccountId}
const app = 'https://console.example.test'
const url = app + '/api/vbazure/restore'
const subject = {object,point}
const vmPath = '/api/v10/restorePoints/virtualMachines/'
const store = path.join(scratch,'data','azure-recovery')
let site

function loadRoutes() {
  const original = Module._load, cwd = process.cwd()
  try {
    // Both cache settings and the recovery receipt directory resolve at import.
    process.chdir(scratch)
    Module._load = function(name,parent,...rest) {
      if (name==='next/headers') return {cookies:async()=>({
        get:key=>key==='veeam_vbazure_source_id'?{value:site.selected}:undefined,
      })}
      if (name==='./config-store') return {
        configStore:{getAll:()=>[],getById:id=>site.sources.get(id)},
        vbrOrigin:source=>'https://'+source.host,
      }
      if (name==='./token-manager') return {tokenManager:{
        getToken:async()=>site.token, peek:()=>null, refreshToken:async()=>{site.renewals++;return 'test-renewed'},
      }}
      return original.call(this,name.startsWith('@/')?path.join(__dirname,'..',name.slice(2)):name,parent,...rest)
    }
    return {
      route:require('../app/api/vbazure/restore/route.ts'),
      history:require('../app/api/vbazure/recovery-sessions/route.ts'),
      fileRoute:require('../app/api/vbazure/restore/files/route.ts'),
      cartRoute:require('../app/api/vbazure/restore/files/restore/route.ts'),
    }
  } finally {
    Module._load = original
    process.chdir(cwd)
  }
}
const {route,history,fileRoute,cartRoute} = loadRoutes()

function appliance(t) {
  const source = {id:randomUUID(),name:'Test appliance',platform:'vbazure',protocol:'https',host:'azure.example.test',
    username:'test-user',password:'test-secret'}
  const other = {...source,id:randomUUID(),host:'second.example.test'}
  site = {
    source,other,selected:source.id,sources:new Map([[source.id,source],[other.id,other]]),token:'test-access',renewals:0,
    reads:[],writes:[],checks:[],validation:{id:randomUUID(),status:'Success',result:[]},
    point:{id:point,resourceHashId:'west-vm',pointInTime:'2026-08-10T12:00:00Z',hasOsDisk:true},
    account:{accountId:serviceAccountId,purposes:['VirtualMachineRestore'],name:'Restore operator',password:'private-field'},
    network:{id:'net',name:'Recovery network',subscriptionId:'lab',regionName:'UK West',addressSpaces:['10.0.0.0/16']},
    session:{id:session,status:'Success',executionStartTime:'2026-08-11T11:00:00Z'},
    log:{jobSessionId:session,log:[{status:'Success',message:'Completed'}]},
    accept:()=>Response.json({id:session,status:'Running',internal:'private-field'},{status:202}),
  }
  const page = (...results)=>Response.json({results,offset:0,totalCount:results.length})
  const resource = {id:'west-vm',name:'West VM',regionName:'UK West',resourceGroupName:'test-group',subscriptionName:'Lab'}
  const disk = {diskId:'disk1',diskName:'os'}
  t.mock.method(globalThis,'fetch',async (input,init)=>{
    const endpoint = new URL(input)
    const resourcePath = endpoint.pathname
    assert.equal(endpoint.host,site.sources.get(site.selected).host)
    if (init.method==='POST') {
      if(resourcePath===vmPath+'validateRestoreVirtualMachines') {
        site.checks.push(JSON.parse(init.body))
        return Response.json(site.validation,{status:202})
      }
      site.writes.push({path:resourcePath,body:init.body ? JSON.parse(init.body) : undefined,redirect:init.redirect})
      return site.accept(endpoint)
    }
    assert.equal(init.method,'GET')
    site.reads.push(resourcePath)
    if (resourcePath==='/api/v10/jobSessions') {
      if (site.historyError) return new Response(null,{status:site.historyError})
      return page(...(site.currentRows || []))
    }
    if (resourcePath==='/api/v10/jobSessions/'+session && site.sessionError) return new Response(null,{status:site.sessionError})
    if (resourcePath==='/api/v10/operations/'+site.validation.id) return Response.json(site.finalValidation)
    if (resourcePath==='/api/v10/jobSessions/'+site.session.id) return Response.json(site.session)
    if (site.taskPath && resourcePath===site.taskPath) return Response.json(site.task)
    switch(resourcePath) {
      case '/api/v10/protectedItem/virtualMachines':return page(resource)
      case '/api/v10/protectedItem/virtualMachines/west-vm':return Response.json(resource)
      case '/api/v10/restorePoints/virtualMachines':return page(site.point)
      case vmPath+point:return Response.json(site.point)
      case vmPath+'snapshots':return page({vmId:resource.id,name:resource.name,osDisk:disk,serviceAccountId:'source-account'})
      case vmPath+'diskSnapshots':return page(disk)
      case '/api/v10/accounts/azure/service':return page(site.account)
      case '/api/v10/cloudInfrastructure/subscriptions':return page({id:'lab',name:'Lab',tenantId:'lab-tenant',environment:'Global'})
      case '/api/v10/cloudInfrastructure/regions':return page({id:'ukwest',name:'UK West'})
      case '/api/v10/cloudInfrastructure/resourceGroups':return page({id:'rg',name:'New group',subscriptionId:'lab'})
      case '/api/v10/cloudInfrastructure/virtualNetworks':return page(site.network)
      case '/api/v10/cloudInfrastructure/virtualMachineSizes':return Response.json([{name:'Standard_B2s'}])
      case '/api/v10/jobSessions/'+session:return Response.json(site.session)
      case '/api/v10/jobSessions/'+session+'/log':return Response.json(site.log)
      default:return page()
    }
  })
  return site
}

async function post(input,headers={},handler=route) {
  const endpoint = handler===cartRoute ? url+'/files/restore' : handler===fileRoute ? url+'/files' : url
  const request = new NextRequest(endpoint,{method:'POST',headers:{origin:app,'content-type':'application/json',...headers},
    body:JSON.stringify(input)})
  const response = await handler.POST(request)
  assert.equal(response.headers.get('cache-control'),'private, no-store')
  const body = await response.json()
  assert.doesNotMatch(JSON.stringify(body),/private-field|test-access|test-secret/)
  return {status:response.status,body}
}
const review = ()=>({...subject,step:'review',source:site.source.id,draft})
async function approved(selection=draft) {
  const input = {...review(),draft:selection}
  const result = await post(input)
  assert.equal(result.status,200)
  const {ticket,summary,expiresAt} = result.body
  assert.ok(ticket && expiresAt>Date.now())
  assert.equal('confirmation' in result.body,false)
  assert.equal(Object.fromEntries(summary).Resource,'West VM')
  assert.equal(Object.fromEntries(summary)['Power on after restore'],'No')
  assert.equal(Object.fromEntries(summary)['Service account'],'Restore operator')
  return {...input,step:'submit',ticket}
}
async function status(source=site.source.id,id=session) {
  const response = await route.GET(new NextRequest(url+'?'+new URLSearchParams({source,session:id})))
  assert.equal(response.headers.get('cache-control'),'private, no-store')
  return {status:response.status,body:await response.json()}
}

async function historyPage(days='all') {
  const response=await history.GET(new NextRequest(app+'/api/vbazure/recovery-sessions?refresh=1&days='+days))
  assert.equal(response.headers.get('cache-control'),'private, no-store')
  const body=await response.json()
  assert.doesNotMatch(JSON.stringify(body),/private-field|test-access|test-secret|flrLink/)
  return {status:response.status,rows:body.data?.rows}
}

test('Recovery Center keeps the reviewed VM diagram when the native session expires, scoped to its appliance and account',async t=>{
  const fixture=appliance(t)
  const selection={...draft,mode:'new',name:'Copy',subscriptionId:'lab',regionId:'ukwest',resourceGroupId:'rg',
    networkId:'net',subnet:'recovered',vmSizeName:'Standard_B2s'}
  const submit=await approved(selection)
  assert.equal((await post(submit)).status,202)
  const first=(await historyPage()).rows
  assert.equal(first.length,1)
  assert.equal(first[0].target,'Copy')
  assert.ok(first[0].saved && !first[0].filesReady)
  const at=new Date(Date.now()-45*86400000).toISOString()
  Object.assign(fixture.session,{type:'RestoreVms',executionStartTime:at,executionStopTime:at,status:'Success'})
  fixture.currentRows=[fixture.session]
  const active=(await historyPage()).rows
  assert.equal(active.length,1)
  assert.equal(active[0].target,'Copy')
  assert.equal(active[0].status,'success')
  assert.equal(active[0].saved,undefined)
  fixture.currentRows=[]
  fixture.sessionError=404
  const saved=(await historyPage()).rows
  assert.equal(saved[0].status,'success')
  assert.ok(saved[0].saved)
  assert.equal((await historyPage('30')).rows.length,0)
  const old=(await status()).body
  assert.equal(old.saved,true)
  assert.equal(old.vmRestore.source.name,'West VM')
  assert.equal(old.vmRestore.target.name,'Copy')
  assert.equal(old.vmRestore.target.subnet,'recovered')
  assert.deepEqual(old.log,[])
  fixture.sessionError=403
  fixture.historyError=403
  assert.equal((await status()).status,403)
  assert.equal((await historyPage()).status,403)
  fixture.sessionError=410
  fixture.historyError=0
  fixture.selected=fixture.other.id
  assert.equal((await historyPage()).rows.length,0)
  assert.equal((await status(fixture.other.id)).status,410)
  fixture.selected=fixture.source.id
  fixture.source.username='another-operator'
  assert.equal((await historyPage()).rows.length,0)
  assert.equal((await status()).status,410)
  assert.equal(fixture.writes.length,1)
})

test('Native VM restore parameters and logs open for externally started sessions across outcomes',async t=>{
  const fixture=appliance(t)
  const vmRestoreParameters={sourceVmName:'VM-A',reason:'private-field',configParameters:{virtualMachine:{
    name:'VM-B',region:'East',vmSizeName:'Standard_D2',virtualNetworkSubnetName:'Private'}}}
  Object.assign(fixture.session,{type:'RestoreVms',_embeddedResources:{vmRestoreParameters}})
  fixture.log.log=Array.from({length:53},(_,i)=>({status:'Success',message:'Step '+i}))
  for(const state of ['Running','Failed','Warning','Canceled','Success']){
    fixture.session.status=state
    const progress=(await status()).body
    assert.equal(progress.vmRestore.source.name,'VM-A')
    assert.equal(progress.vmRestore.target.name,'VM-B')
    assert.equal(progress.vmRestore.target.region,'East')
    assert.equal(progress.log.length,53)
    assert.equal(progress.state,state)
    assert.doesNotMatch(JSON.stringify(progress),/private-field/)
  }
  fixture.sessionError=404
  const saved=(await status()).body
  assert.equal(saved.saved,true)
  assert.equal(saved.vmRestore.target.region,'East')
  assert.equal(saved.vmRestore.target.subnet,'Private')
  assert.deepEqual(saved.log,[])
  assert.deepEqual(fixture.writes,[])
})

test('Saved file recovery summaries never resurrect ended workers or expose file links',async t=>{
  const fixture=appliance(t)
  Object.assign(fixture.session,{type:'FileLevelRestore',status:'Running',fileLevelRestoreJobInfo:{
    isFlrSessionReady:true,vmName:'Files VM',flrLink:{url:'https://private-field.test/session?token=private-field'}}})
  assert.equal((await status()).body.fileSession.ready,true)
  fixture.sessionError=404
  const old=(await status()).body
  assert.equal(old.resource,'Files VM')
  assert.equal(old.status,'other')
  assert.equal(old.fileSession,undefined)
  assert.equal(old.fileUrl,undefined)
  const rows=(await historyPage()).rows
  assert.ok(rows[0].saved && !rows[0].filesReady)
  assert.equal((await historyPage('1')).status,400)
})

test('Azure restore HTTP guards and strict inputs reject requests before any appliance calls',async t=>{
  const fixture = appliance(t)
  for (const origin of ['', 'https://other.example.test','null']) {
    assert.equal((await post(review(),{origin,'x-forwarded-host':'other.example.test'})).status,403)
  }
  assert.equal((await post(review(),{'content-type':'text/plain'})).status,415)
  assert.equal((await post({...review(),draft:{...draft,path:'/native'}})).status,400)
  assert.equal((await post({...review(),body:{startVmAfterRestore:true}})).status,400)
  assert.equal((await post({...review(),source:fixture.other.id})).status,409)
  assert.equal((await status(fixture.other.id)).status,409)
  assert.equal((await status(fixture.source.id,'../invalid')).status,400)
  assert.equal(fixture.reads.length+fixture.writes.length,0)
})

test('Options and review are read-only, the review ticket binds operator inputs and current appliance evidence',async t=>{
  const fixture = appliance(t)
  const options = await post({...subject,step:'options',selection:{operation:'vm',mode:'original'}})
  assert.equal(options.status,200)
  assert.equal(options.body.point.id,point)
  assert.deepEqual(options.body.options.serviceAccounts,[{id:serviceAccountId,name:'Restore operator'}])
  const submit = await approved()
  const changed = submit.ticket.endsWith('0')?'1':'0'
  for (const [patch,expected] of [
    [{ticket:'invalid'},409],
    [{ticket:submit.ticket.slice(0,-1)+changed},409],
    [{ticket:undefined},400],
    [{ticket:''},400],
    [{draft:{...draft,startVmAfterRestore:true}},409],
    [{draft:{...draft,reason:'Changed reason'}},409],
  ]) assert.equal((await post({...submit,...patch})).status,expected)
  fixture.selected=fixture.other.id
  assert.equal((await post(submit)).status,409)
  assert.equal((await post({...submit,source:fixture.selected})).status,409)
  fixture.selected=fixture.source.id
  fixture.account.name='Renamed'
  assert.equal((await post(submit)).status,409)
  fixture.account.name='Restore operator'
  fixture.point.resourceHashId='same-name-different-vm'
  assert.equal((await post(submit)).status,409)
  fixture.point.resourceHashId='west-vm'
  fixture.point.isCorrupted=true
  assert.equal((await post(submit)).status,409)
  fixture.point.isCorrupted=false
  fixture.point.pointInTime='2026-08-10T13:00:00Z'
  assert.equal((await post(submit)).status,409)
  fixture.point.pointInTime='2026-08-10T12:00:00Z'
  fixture.source.password='rotated'
  assert.equal((await post(submit)).status,409)
  assert.ok(fixture.reads.filter(path=>path===vmPath+point).length>=7)
  assert.equal(fixture.writes.length,0)
})

test('A reviewed VM download starts without typed confirmation and cannot switch to original location',async t=>{
  const fixture=appliance(t)
  const input={...review(),draft:{operation:'files',mode:'download',reason:'Browse backed up files'}}
  const result=await post(input)
  assert.equal(result.status,200)
  assert.equal(Object.fromEntries(result.body.summary).Destination,'Download only')
  assert.equal('confirmation' in result.body,false)
  const submit={...input,step:'submit',ticket:result.body.ticket}
  assert.equal((await post({...submit,draft:{...input.draft,mode:'original',serviceAccountId}})).status,409)
  assert.equal(fixture.writes.length,0)
  assert.equal((await post(submit)).status,202)
  assert.deepEqual(fixture.writes,[{path:vmPath+point+'/restoreFile',redirect:'error',
    body:{reason:input.draft.reason,flrRto:false}}])
})

test('Expired Azure recovery approvals and revoked access cannot submit',async t=>{
  const fixture=appliance(t)
  const submit = await approved()
  const now = Date.now()
  const clock = t.mock.method(Date,'now',()=>now+11*60*1000)
  assert.equal((await post(submit)).status,409)
  clock.mock.restore()
  fixture.token=null
  assert.equal((await post(submit)).status,401)
  assert.equal(fixture.writes.length,0)
})

test('Alternate VM recovery binds the selected subnet and the resolved native destination',async t=>{
  const fixture=appliance(t)
  const selection={...draft,mode:'new',name:'NewVM',subscriptionId:'lab',regionId:'ukwest',resourceGroupId:'rg',
    networkId:'net',subnet:'recovered',vmSizeName:'Standard_B2s'}
  const submit=await approved(selection)
  assert.equal(fixture.checks.length,1)
  assert.ok(fixture.checks[0].validationSteps.includes('Permissions'))
  assert.ok(fixture.checks[0].validationSteps.includes('Subnet'))
  assert.equal((await post({...submit,draft:{...selection,subnet:'different'}})).status,409)
  // A change invisible in the display summary must still break the native payload seal.
  fixture.network.addressSpaces=['10.1.0.0/16']
  assert.equal((await post(submit)).status,409)
  assert.equal(fixture.writes.length,0)
  fixture.network.addressSpaces=['10.0.0.0/16']
  assert.equal((await post(submit)).status,202)
  assert.equal(fixture.writes.length,1)
  const target=fixture.writes[0].body.toAlternative
  assert.deepEqual(fixture.checks[0].restoreOptions,[{...fixture.writes[0].body,restorePointId:point}])
  assert.equal(target.subscription.tenantId,'lab-tenant')
  fixture.session.type='RestoreVms'
  const details=(await status()).body.vmRestore
  assert.equal(details.source.name,'West VM')
  assert.equal(details.target.name,'NewVM')
  assert.equal(details.target.subnet,'recovered')
  assert.equal(details.startVmAfterRestore,false)
  assert.equal(target.virtualNetwork.name,'Recovery network')
  assert.equal(target.osDisk.name,'NewVM-os')
  assert.equal(target.subnet.name,'recovered')
})

test('Native asynchronous placement validation shows warnings and blocks item errors even on operation success',async t=>{
  const fixture=appliance(t)
  const selection={...draft,mode:'new',name:'NewVM',subscriptionId:'lab',regionId:'ukwest',resourceGroupId:'rg',
    networkId:'net',subnet:'recovered',vmSizeName:'Standard_B2s'}
  const input={...review(),draft:selection}
  fixture.finalValidation={...fixture.validation,result:[
    {severity:'Warning',messageId:'The original public IP address is not available',message:'private-field'},
    {severity:'Warning',messageId:'The CPU quota limit has been exceeded',message:'Maximum allowed: 10, current in use: 4, requested: 2. Workers may take up to: 12.'},
  ]}
  fixture.validation.status='Running'
  const reviewed=await post(input)
  assert.equal(reviewed.status,200)
  assert.match(reviewed.body.validationWarnings[0],/public IP/)
  assert.match(reviewed.body.validationWarnings[1],/quota is 10/)
  assert.equal(reviewed.body.vmRestore.target.region,'UK West')
  fixture.validation={...fixture.finalValidation,result:[{severity:'Error',messageId:'Cannot find the resource',message:'Missing subnet private-field'}]}
  const invalid=await post(input)
  assert.equal(invalid.status,409)
  assert.match(invalid.body.error,/subnet/)
  assert.equal(invalid.body.ticket,undefined)
  fixture.validation.result=null
  assert.equal((await post(input)).status,502)
  assert.deepEqual(fixture.writes,[])
})

test('New location blocks the native overwrite warning on review and if the name is taken after review',async t=>{
  const fixture=appliance(t)
  const selection={...draft,mode:'new',name:'NewVM',subscriptionId:'lab',regionId:'ukwest',resourceGroupId:'rg',
    networkId:'net',subnet:'recovered',vmSizeName:'Standard_B2s'}
  const submit=await approved(selection)
  for(const resource of ['machine','disk']) {
    fixture.validation.result=[{severity:'Warning',messageId:'The original virtual '+resource+' will be overwritten'}]
    for (const input of [{...review(),draft:selection},submit]) {
      const blocked=await post(input)
      assert.equal(blocked.status,409)
      assert.match(blocked.body.error,/overwritten/)
      assert.equal(blocked.body.uncertain,false)
    }
  }
  assert.equal(fixture.writes.length,0)
})

test('Native rejection identifies the field without showing raw problem details',async t=>{
  const fixture=appliance(t)
  const submit=await approved()
  fixture.accept=()=>Response.json({errors:{'toAlternative.subscription.tenantId':['private-field']},detail:'private-field'},{status:400})
  const result=await post(submit)
  assert.equal(result.status,400)
  assert.equal(result.body.uncertain,false)
  assert.match(result.body.error,/tenant/)
  assert.equal(fixture.writes.length,1)
})

test('Only one concurrent restore dispatches. The receipt is reusable and polling reports the same session',async t=>{
  const fixture=appliance(t)
  const submit = await approved()
  let signal,release
  const sent = new Promise(resolve=>{signal=resolve})
  const gate = new Promise(resolve=>{release=resolve})
  const accepted = fixture.accept
  fixture.accept=async()=>{signal();await gate;return accepted()}
  const first = post(submit)
  try {
    await Promise.race([sent,first.then(()=>assert.fail('Submission did not reach the appliance'))])
    const concurrent = await post(submit)
    assert.equal(concurrent.status,409)
    assert.equal(concurrent.body.uncertain,true)
  } finally { release() }
  const result = await first
  assert.deepEqual(result,{status:202,body:{sessionId:session,status:'Running'}})
  assert.deepEqual(await post(submit),result)
  assert.deepEqual(fixture.writes,[{path:vmPath+point+'/restoreVirtualMachine',redirect:'error',
    body:{reason:draft.reason,serviceAccountId,sourceServiceAccountId:'source-account',startVmAfterRestore:false}}])
  const files = fs.readdirSync(store).map(folder=>path.join(store,folder,'accepted.json')).filter(name=>fs.existsSync(name))
  assert.ok(files.length)
  for(const file of files) assert.doesNotMatch(fs.readFileSync(file,'utf8'),/private-field|test-secret|test-access|West VM|Test the selected/)
  const progress = await status()
  assert.equal(progress.status,200)
  assert.equal(progress.body.sessionId,session)
  assert.equal(progress.body.status,'success')
  assert.equal(progress.body.log[0].message,'Completed')
  fixture.log.jobSessionId=randomUUID()
  assert.deepEqual((await status()).body.log,[])
  fixture.session.id=randomUUID()
  assert.equal((await status()).status,404)
  assert.equal(fixture.writes.length,1)
})

function vmFiles(t) {
  const fixture=appliance(t)
  Object.assign(fixture.session,{
    type:'FileLevelRestore',status:'Running',
    fileLevelRestoreJobInfo:{vmId:'west-vm',vmName:'West VM',isFlrSessionReady:true,initiator:'private-field',
      restorePointCreatedDateUtc:fixture.point.pointInTime},
  })
  const source=fixture.source.id
  const browse={source,session,action:'browse',path:'',offset:0}
  const stop={source,session,action:'stop'}
  return {fixture,browse,stop}
}
const filePost=(input,headers)=>post(input,headers,fileRoute)

test('VM file browsing and stop reject untrusted origins, other appliances and arbitrary native actions',async t=>{
  const {fixture,browse,stop}=vmFiles(t)
  for (const input of [browse,stop]) {
    assert.equal((await filePost(input,{origin:'https://other.example.test'})).status,403)
    assert.equal((await filePost(input,{origin:''})).status,403)
    assert.equal((await filePost(input,{'content-type':'text/plain'})).status,415)
    assert.equal((await filePost({...input,source:fixture.other.id})).status,409)
    assert.equal((await filePost({...input,session:'../another-session'})).status,400)
  }
  for (const input of [
    {...stop,action:'restore'}, {...stop,path:'/jobSessions/another/stop'},
    {...browse,body:{flrRto:true}}, {...browse,offset:-1}, {...browse,offset:1.5},
    ...['../etc','/folder/../sibling','C:\\Windows\\..\\Users','/with\0nul'].map(path=>({...browse,path})),
  ]) assert.equal((await filePost(input)).status,400)
  assert.deepEqual(fixture.reads,[])
  assert.deepEqual(fixture.writes,[])
})

test('VM file operations recheck the exact active session and readiness against live appliance state',async t=>{
  const {fixture,browse,stop}=vmFiles(t)
  const active=fixture.session
  const progress=(await status()).body.fileSession
  assert.equal(progress.vm,'West VM')
  assert.equal(progress.objectId,object)
  assert.equal(progress.active,true)
  assert.equal(progress.ready,true)
  assert.equal(progress.stopping,false)
  for (const changes of [
    {id:randomUUID()}, {type:'RestoreVms'}, {type:'FileShareFileRestore'},
    {status:'Success'}, {status:'Canceled'}, {status:'Canceling'}, {executionStopTime:'2026-08-11T11:01:10Z'},
  ]) {
    fixture.session={...active,...changes}
    for (const input of [browse,stop]) {
      const result=await filePost(input)
      assert.ok(result.status>=400 && result.status<500,JSON.stringify({changes,result}))
    }
  }
  fixture.session={...active,fileLevelRestoreJobInfo:{vmName:'West VM',isFlrSessionReady:false}}
  assert.equal((await filePost(browse)).status,409)
  assert.deepEqual(fixture.writes,[])
})

test('Download-only sessions without a worker link stay read-only and poll through a provisional end time',async t=>{
  const {fixture,browse,stop}=vmFiles(t)
  fixture.accept=()=>Response.json({title:'Service account ID is not specified for the FLR to the original location session',traceId:'private-field'},{status:400})
  const page=await filePost(browse)
  assert.equal(page.status,409)
  assert.deepEqual(fixture.writes.map(write=>write.path),['/api/v10/flr/'+session+'/browse'])
  assert.doesNotMatch(JSON.stringify(page.body),/private-field/)
  fixture.session.status='Canceling'
  fixture.session.executionStopTime='2026-08-11T11:05:10Z'
  const pending=(await status()).body.fileSession
  assert.ok(pending.stopping && pending.active && !pending.ready)
  assert.equal((await filePost(stop)).status,409)
  fixture.session.status='Success'
  assert.equal((await status()).body.fileSession.active,false)
  assert.equal(fixture.writes.length,1)
})

function downloadMount(t) {
  const {fixture,browse}=vmFiles(t)
  fixture.session.fileLevelRestoreJobInfo.flrLink={
    url:'https://worker.example.test/'+session+'/?token=private-field',thumbprint:'a'.repeat(64),
  }
  fixture.accept=()=>Response.json({title:'Service account ID is not specified for the FLR to the original location session'},{status:400})
  return {fixture,browse}
}

test('A download-only worker listing stays read-only even when the appliance later allows original-location access',async t=>{
  const {fixture,browse}=downloadMount(t)
  const worker=require('../lib/server/azure-worker-download.ts')
  const item={name:'readme.txt',path:'/readme.txt',type:'File',size:13}
  t.mock.method(worker,'browseWorker',async ({link,session:id},path,offset,limit)=>{
    assert.equal(link.url,fixture.session.fileLevelRestoreJobInfo.flrLink.url)
    assert.equal(id,session)
    assert.equal(path,browse.path)
    return {items:[item],offset,limit,total:1,hasMore:false}
  })
  const page=await filePost(browse)
  assert.equal(page.status,200)
  assert.equal(page.body.downloadOnly,true)
  const {token,...metadata}=page.body.items[0]
  assert.ok(token)
  assert.deepEqual(metadata,item)
  fixture.accept=()=>Response.json({results:[],offset:0,limit:1})
  const selection={source:browse.source,session,items:[{path:item.path,type:item.type,token}],mode:'Keep'}
  assert.equal((await cartPost({...selection,step:'review'})).status,409)
  assert.equal((await cartPost({...selection,step:'submit',ticket:'invalid'})).status,409)
  assert.deepEqual(fixture.writes.map(write=>write.path),['/api/v10/flr/'+session+'/browse'])
})

test('Worker DNS failure produces a recoverable error without sharing the worker URL or starting another session',async t=>{
  const {fixture,browse}=downloadMount(t)
  t.mock.method(tls,'connect',()=>{
    const socket=new EventEmitter()
    socket.setTimeout=()=>socket
    socket.destroy=()=>{}
    process.nextTick(()=>socket.emit('error',Object.assign(Error('private-field'),{code:'ENOTFOUND'})))
    return socket
  })
  const page=await filePost(browse)
  assert.equal(page.status,502)
  assert.match(page.body.error,/resolve|DNS/i)
  assert.doesNotMatch(page.body.error,/worker\.example|token=/)
  assert.deepEqual(fixture.writes.map(write=>write.path),['/api/v10/flr/'+session+'/browse'])
})

test('Mounted Windows volumes with empty itemPath and parent-only paths open the actual guest folders',async t=>{
  const {fixture,browse}=vmFiles(t)
  const listing=(path,names)=>Response.json({offset:0,limit:100,results:names.map(name=>({type:'Folder',itemPath:path,name}))})
  fixture.accept=()=>listing('',['Volume0','C:'])
  const root=await filePost(browse)
  assert.deepEqual(root.body.items.map(i=>i.path),['Volume0\\','C:\\'])
  assert.ok(root.body.items.every(item=>!item.token),'Mounted volumes must not be selectable')
  for (const [path,base,name] of [['C:\\','C:','Windows'],['C:\\Windows','C:\\Windows','System32'],['Volume0\\','Volume0','Boot']]) {
    fixture.accept=()=>listing(base,[name])
    const child=await filePost({...browse,path})
    assert.equal(child.body.items[0].path,base+'\\'+name)
  }
})

test('VM file browser pages folders and returns only item metadata, preserving zero-byte files',async t=>{
  const {fixture,browse}=vmFiles(t)
  const modified='2026-08-11T11:00:10.000Z'
  const directory='C:\\Windows'
  const queries=[]
  fixture.accept=endpoint=>{
    const offset=Number(endpoint.searchParams.get('Offset') ?? NaN)
    const limit=Number(endpoint.searchParams.get('Limit'))
    queries.push({offset,limit})
    const results=offset===0 ? [{name:'C:',type:'Folder',itemPath:'C:\\'}] : [
      {name:'System32',type:'Folder',itemPath:directory+'\\System32',internal:'private-field'},
      {name:'empty.txt',type:'File',itemPath:directory+'\\empty.txt',size:0,lastModificationTime:modified,contents:'private-field'},
    ]
    return Response.json({results,offset,limit,totalCount:offset+results.length,_links:{self:'private-field'}})
  }
  const root=await filePost(browse)
  assert.equal(root.status,200)
  assert.equal(root.body.downloadOnly,false)
  assert.equal(root.body.items[0].type,'Folder')
  assert.ok(queries[0].limit>0)
  const offset=queries[0].limit
  const page=await filePost({...browse,path:directory,offset})
  assert.equal(page.status,200)
  assert.equal(page.body.downloadOnly,false)
  assert.deepEqual(queries,[{offset:0,limit:offset},{offset,limit:offset}])
  assert.equal(page.body.offset,offset)
  assert.equal(page.body.total,offset+2)
  assert.equal(page.body.hasMore,false)
  assert.equal(page.body.items[0].type,'Folder')
  assert.equal(page.body.items[0].path,directory+'\\System32')
  const {token,...metadata}=page.body.items[1]
  assert.ok(token && page.body.items[0].token && token!==page.body.items[0].token)
  assert.deepEqual(metadata,{type:'File',path:directory+'\\empty.txt',name:'empty.txt',size:0,modified})
  assert.equal(fixture.writes.length,2)
  assert.ok(fixture.writes.every(w=>w.path==='/api/v10/flr/'+session+'/browse' && w.redirect==='error'))
  assert.deepEqual(fixture.writes[1].body,{path:directory})
})

test('VM file browser handles capped appliance pages and rejects stale or invalid listings',async t=>{
  const {fixture,browse}=vmFiles(t)
  const item={type:'Folder',itemPath:'/usr',name:'local'}
  let page={offset:0,limit:1,totalCount:null,results:[item]}
  fixture.accept=()=>Response.json(page)
  const input={...browse,path:'/usr'}
  const first=await filePost(input)
  assert.equal(first.status,200)
  assert.equal(first.body.hasMore,true)
  assert.equal(first.body.items[0].path,'/usr/local')
  assert.equal((await filePost({...input,offset:1})).status,502)
  page={offset:0,limit:1,totalCount:0,results:[]}
  assert.equal((await filePost(input)).body.hasMore,false)
  page.results=[{...item,itemPath:'/usr/../other'}]
  assert.equal((await filePost(input)).status,502)
})

test('Close session requests only the VM file session stop and follows its actual state',async t=>{
  const {fixture,stop}=vmFiles(t)
  fixture.session.fileLevelRestoreJobInfo.isFlrSessionReady=false
  fixture.accept=()=>new Response(null,{status:204})
  const result=await filePost(stop)
  assert.ok(result.status===200 || result.status===202)
  assert.deepEqual(result.body,{stopping:true})
  assert.deepEqual(fixture.writes,[{path:'/api/v10/jobSessions/'+session+'/stop',body:undefined,redirect:'error'}])
  fixture.session.status='Canceling'
  assert.equal((await status()).body.fileSession.stopping,true)
  fixture.session.status='Canceled'
  assert.equal((await status()).body.fileSession.active,false)
})

test('A lost VM file session stop response never causes automatic replay',async t=>{
  const {fixture,stop}=vmFiles(t)
  fixture.accept=()=>{throw Error('private-field')}
  assert.ok((await filePost(stop)).status>=500)
  assert.equal(fixture.writes.length,1)
  assert.equal(fixture.renewals,0)
})

const cartPost=(input,headers)=>post(input,headers,cartRoute)
async function rejectedCart(input) {
  const result=await cartPost(input)
  assert.ok(result.status>=400 && result.status<500,JSON.stringify(result.body))
}

// Obtain signatures from the live route code. The user selects a file and a
// folder on one page, then browses into the folder on a separate request.
async function fileCart(t,mode='Keep') {
  const {fixture}=vmFiles(t)
  const context={source:fixture.source.id,session:randomUUID()}
  fixture.session.id=context.session
  const base='/api/v10/flr/'+context.session
  const restore=base+'/restore'
  const stop='/api/v10/jobSessions/'+context.session+'/stop'
  const taskId=randomUUID()
  const entries={
    '':[['C:','Folder']],
    'C:\\Data':[['report.txt','File'],['Archive','Folder']],
    'C:\\Data\\Archive':[['note.txt','File']],
  }
  fixture.taskPath=restore+'/'+taskId+'/status'
  fixture.transfer=()=>Response.json({restoreTaskId:taskId,internal:'private-field'})
  fixture.accept=endpoint=>{
    if (endpoint.pathname===restore) return fixture.transfer()
    if (endpoint.pathname===stop) return new Response(null,{status:204})
    assert.equal(endpoint.pathname,base+'/browse')
    if (fixture.downloadOnly) return Response.json({title:'Service account ID is not specified for the FLR to the original location session'},{status:400})
    const parent=fixture.writes.at(-1).body.path
    return Response.json({offset:0,limit:100,results:entries[parent].map(([name,type])=>({name,type,itemPath:parent}))})
  }
  async function list(path) {
    const page=await filePost({...context,action:'browse',path,offset:0})
    assert.equal(page.status,200)
    return page.body.items.map(({path,type,token})=>({path,type,token}))
  }
  const items=await list('C:\\Data')
  const paths=items.map(item=>item.path)
  const review={...context,step:'review',items,mode}
  const progress={...context,step:'status',taskId}
  const transfers=()=>fixture.writes.filter(w=>w.path===restore)
  const close=()=>filePost({...context,action:'stop'})
  fixture.task={restoreTaskId:taskId,results:paths.map(path=>({path,status:'Running',internal:'private-field'}))}
  async function approve() {
    const result=await cartPost(review)
    assert.equal(result.status,200,JSON.stringify(result.body))
    const {ticket,vm,expiresAt}=result.body
    assert.ok(ticket && expiresAt>Date.now())
    assert.equal(vm,'West VM')
    assert.equal('confirmation' in result.body,false)
    return {...review,step:'submit',ticket}
  }
  return {fixture,review,progress,approve,transfers,close,list,restore,stop,paths}
}

test('File cart accepts only signed, distinct items from the current appliance and mounted VM',async t=>{
  const {fixture,review,list,transfers}=await fileCart(t)
  const [file,folder]=review.items
  const [nested]=await list(folder.path)
  assert.equal((await cartPost(review,{origin:'https://other.example.test'})).status,403)
  assert.equal((await cartPost(review,{'content-type':'text/plain'})).status,415)
  for (const patch of [
    {mode:'Download'}, {alternativePath:'C:\\Other'}, {source:fixture.other.id},
    {items:[]}, {items:[file,file]}, {items:[folder,nested]}, {items:[nested,folder]},
    {items:[{...file,type:'Folder'}]}, {items:[{...file,token:folder.token}]},
    {items:[{...file,path:'C:\\Other.txt'}]}, {items:[{...file,path:'C:\\Data\\..\\Other.txt'}]},
    {items:[{...folder,path:'C:\\'}]},
  ]) {
    await rejectedCart({...review,...patch})
  }
  // Switch the active fixture too, so the currently selected appliance and
  // session still match the request, but not the original signatures.
  fixture.selected=fixture.other.id
  await rejectedCart({...review,source:fixture.selected})
  fixture.selected=fixture.source.id
  fixture.session.id=randomUUID()
  await rejectedCart({...review,session:fixture.session.id})
  fixture.session.id=review.session
  fixture.source.password='rotated'
  await rejectedCart(review)
  assert.deepEqual(transfers(),[])
})

test('Original location review binds the mode, selected entries and active VM, and expires',async t=>{
  const {fixture,review,approve,transfers}=await fileCart(t)
  const submit=await approve()
  for (const patch of [
    {mode:'Overwrite'}, {items:review.items.slice(0,1)}, {ticket:undefined},
    {ticket:''}, {ticket:submit.ticket.slice(0,-1)},
  ]) await rejectedCart({...submit,...patch})
  fixture.downloadOnly=true
  await rejectedCart(review)
  await rejectedCart(submit)
  fixture.downloadOnly=false
  fixture.session.fileLevelRestoreJobInfo.vmName='Other VM'
  await rejectedCart(submit)
  fixture.session.fileLevelRestoreJobInfo.vmName='West VM'
  fixture.session.fileLevelRestoreJobInfo.isFlrSessionReady=false
  await rejectedCart(submit)
  fixture.session.fileLevelRestoreJobInfo.isFlrSessionReady=true
  const now=Date.now()
  const clock=t.mock.method(Date,'now',()=>now+60*60*1000)
  try { await rejectedCart(submit) } finally { clock.mock.restore() }
  assert.deepEqual(transfers(),[])
})

test('Reviewed cart posts only the exact original paths, tracks the correct task and protects an active restore from closure',async t=>{
  const {fixture,progress,approve,transfers,close,restore,stop,paths}=await fileCart(t)
  const submit=await approve()
  assert.deepEqual(transfers(),[])
  const accepted=await cartPost(submit)
  assert.equal(accepted.status,202,JSON.stringify(accepted.body))
  assert.equal(accepted.body.taskId,progress.taskId)
  assert.deepEqual(transfers(),[{path:restore,body:{itemPaths:paths,restoreType:'Keep'},redirect:'error'}])
  const running=await cartPost(progress)
  assert.equal(running.status,200)
  assert.equal(running.body.finished,false)
  assert.equal(running.body.success,false)
  assert.deepEqual(running.body.results,paths.map(path=>({path,status:'Running'})))
  assert.ok(fixture.reads.includes(fixture.taskPath))
  assert.equal((await close()).status,409)
  assert.equal(fixture.writes.some(w=>w.path===stop),false)
  await rejectedCart({...progress,source:fixture.other.id})
  fixture.session.type='RestoreVms'
  await rejectedCart(progress)
  fixture.session.type='FileLevelRestore'
  fixture.task.restoreTaskId=randomUUID()
  assert.equal((await cartPost(progress)).status,502)
  fixture.task.restoreTaskId=progress.taskId
  const rows=fixture.task.results
  rows[0].status='Success'
  for (const partial of [[],[rows[0]],[rows[0],rows[0]],rows]) {
    fixture.task.results=partial
    const pending=await cartPost(progress)
    assert.equal(pending.body.finished,false)
    assert.equal(pending.body.success,false)
    assert.equal((await close()).status,409)
  }
  fixture.task.results=rows
  fixture.task.results[1].status='Success'
  const completed=await cartPost(progress)
  assert.equal(completed.body.finished,true)
  assert.equal(completed.body.success,true)
  assert.equal((await close()).status,200)
  assert.equal(fixture.writes.filter(w=>w.path===stop).length,1)
  assert.equal(transfers().length,1)
})

test('An explicit overwrite review cannot be replayed into a second task',async t=>{
  const {fixture,progress,approve,transfers}=await fileCart(t,'Overwrite')
  const submit=await approve()
  const attempts=await Promise.all([cartPost(submit),cartPost(submit)])
  assert.ok(attempts.some(result=>result.status===202 && result.body.taskId===progress.taskId))
  assert.ok(attempts.every(result=>result.status===409 || result.body.taskId===progress.taskId))
  assert.equal(transfers()[0].body.restoreType,'Overwrite')
  const repeat=await cartPost(submit)
  assert.ok(repeat.status===409 || repeat.body.taskId===progress.taskId)
  assert.equal(transfers().length,1)
  fixture.task.results[0].status='Success'
  fixture.task.results[1].status='Failed'
  const result=await cartPost(progress)
  assert.equal(result.body.finished,true)
  assert.equal(result.body.success,false)
})

test('Missing native restore task ID leaves the cart reserved without an automatic or manual replay',async t=>{
  const {fixture,approve,transfers,close,stop}=await fileCart(t)
  const submit=await approve()
  fixture.transfer=()=>Response.json({internal:'private-field'})
  const result=await cartPost(submit)
  assert.equal(result.body.uncertain,true)
  assert.equal((await cartPost(submit)).status,409)
  assert.equal((await close()).status,409)
  assert.equal(fixture.writes.some(w=>w.path===stop),false)
  assert.equal(transfers().length,1)
})

test('VM file recovery keeps worker URLs server-side, including in session logs',async t=>{
  const {fixture}=vmFiles(t)
  const url='https://worker.example.test/files?token=private-field'
  fixture.session.fileLevelRestoreJobInfo.flrLink={url}
  fixture.log.log=[{status:'Running',message:'Browse '+url}]
  const progress=await status()
  assert.equal(progress.body.fileSession.ready,true)
  assert.doesNotMatch(JSON.stringify(progress.body),/worker\.example|private-field/)
  assert.equal(progress.body.fileUrl,undefined)
  assert.equal(fixture.writes.length,0)
})

test('File share links only appear for ready sessions with a secure portal URL',async t=>{
  const fixture=appliance(t)
  fixture.session.type='FileShareFileRestore'
  fixture.session.status='Running'
  fixture.session.fileShareFileLevelRestoreJobInfo={isFlrSessionReady:false,flrLink:{url:'https://helper.example.test/files'}}
  assert.equal((await status()).body.fileUrl,undefined)
  fixture.session.fileShareFileLevelRestoreJobInfo.isFlrSessionReady=true
  assert.equal((await status()).body.fileUrl,'https://helper.example.test/files')
  for (const url of ['http://helper.example.test','https://user@helper.example.test','not a URL']) {
    fixture.session.fileShareFileLevelRestoreJobInfo.flrLink.url=url
    assert.equal((await status()).body.fileUrl,undefined)
  }
  assert.equal(fixture.writes.length,0)
})

for (const [name,accept] of [
  ['empty 202',()=>new Response(null,{status:202})],
  ['202 without a session ID',()=>Response.json({status:'Running'},{status:202})],
  ['connection loss',()=>{throw Error('private-field')}],
  ['appliance failure',()=>new Response('private-field',{status:503})],
]) test('Unconfirmed Azure recovery retains the reservation after '+name,async t=>{
  const fixture = appliance(t)
  const submit = await approved()
  fixture.accept=accept
  const first = await post(submit)
  assert.equal(first.status,502)
  assert.equal(first.body.uncertain,true)
  const second = await post(submit)
  assert.equal(second.status,409)
  assert.equal(second.body.uncertain,true)
  assert.equal(fixture.writes.length,1)
})

test('A native POST rejected with 401 never silently renews credentials or replays',async t=>{
  const fixture = appliance(t)
  const submit = await approved()
  fixture.accept=()=>new Response('private-field',{status:401})
  const result = await post(submit)
  assert.equal(result.status,401)
  assert.equal(result.body.uncertain,false)
  assert.equal(fixture.renewals,0)
  assert.equal(fixture.writes.length,1)
})
