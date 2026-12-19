// Open Backup UI v1.6.0
const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const { randomUUID } = require('node:crypto')
const ts = require('typescript')
const { NextRequest } = require('next/server')

require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file)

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

function loadRoute() {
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
    return require('../app/api/vbazure/restore/route.ts')
  } finally {
    Module._load = original
    process.chdir(cwd)
  }
}
const route = loadRoute()

function appliance(t) {
  const source = {id:randomUUID(),name:'Test appliance',platform:'vbazure',protocol:'https',host:'azure.example.test',
    username:'test-user',password:'test-secret'}
  const other = {...source,id:randomUUID(),host:'second.example.test'}
  site = {
    source,other,selected:source.id,sources:new Map([[source.id,source],[other.id,other]]),token:'test-access',renewals:0,
    reads:[],writes:[],point:{id:point,resourceHashId:'west-vm',pointInTime:'2026-08-10T12:00:00Z',hasOsDisk:true},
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
      site.writes.push({path:resourcePath,body:JSON.parse(init.body),redirect:init.redirect})
      return site.accept()
    }
    assert.equal(init.method,'GET')
    site.reads.push(resourcePath)
    switch(resourcePath) {
      case '/api/v10/protectedItem/virtualMachines':return page(resource)
      case '/api/v10/protectedItem/virtualMachines/west-vm':return Response.json(resource)
      case '/api/v10/restorePoints/virtualMachines':return page(site.point)
      case vmPath+point:return Response.json(site.point)
      case vmPath+'snapshots':return page({vmId:resource.id,name:resource.name,osDisk:disk,serviceAccountId:'source-account'})
      case vmPath+'diskSnapshots':return page(disk)
      case '/api/v10/accounts/azure/service':return page(site.account)
      case '/api/v10/cloudInfrastructure/subscriptions':return page({id:'lab',name:'Lab'})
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

async function post(input,headers={}) {
  const request = new NextRequest(url,{method:'POST',headers:{origin:app,'content-type':'application/json',...headers},
    body:JSON.stringify(input)})
  const response = await route.POST(request)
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
  const {ticket,confirmation,summary,expiresAt} = result.body
  assert.ok(ticket && expiresAt>Date.now())
  assert.equal(confirmation,'West VM')
  assert.equal(Object.fromEntries(summary)['Power on after restore'],'No')
  assert.equal(Object.fromEntries(summary)['Service account'],'Restore operator')
  return {...input,step:'submit',ticket,confirmation,confirmed:true}
}
async function status(source=site.source.id,id=session) {
  const response = await route.GET(new NextRequest(url+'?'+new URLSearchParams({source,session:id})))
  assert.equal(response.headers.get('cache-control'),'private, no-store')
  return {status:response.status,body:await response.json()}
}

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

test('Options and review are read-only, confirmation binds operator inputs and current appliance evidence',async t=>{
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
    [{confirmed:false},400],
    [{confirmation:'west vm'},400],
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
  assert.equal((await post({...submit,draft:{...selection,subnet:'different'}})).status,409)
  // A change invisible in the display summary must still break the native payload seal.
  fixture.network.addressSpaces=['10.1.0.0/16']
  assert.equal((await post(submit)).status,409)
  assert.equal(fixture.writes.length,0)
  fixture.network.addressSpaces=['10.0.0.0/16']
  assert.equal((await post(submit)).status,202)
  assert.equal(fixture.writes.length,1)
  const target=fixture.writes[0].body.toAlternative
  assert.equal(target.virtualNetwork.name,'Recovery network')
  assert.equal(target.osDisk.name,'NewVM-os')
  assert.equal(target.subnet.name,'recovered')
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

test('File-level recovery links only appear for ready sessions with a secure portal URL',async t=>{
  const fixture=appliance(t)
  fixture.session.fileLevelRestoreJobInfo={isFlrSessionReady:false,flrLink:{url:'https://helper.example.test/files'}}
  assert.equal((await status()).body.fileUrl,undefined)
  fixture.session.fileLevelRestoreJobInfo.isFlrSessionReady=true
  assert.equal((await status()).body.fileUrl,'https://helper.example.test/files')
  for (const url of ['http://helper.example.test','https://user@helper.example.test','not a URL']) {
    fixture.session.fileLevelRestoreJobInfo.flrLink.url=url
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
