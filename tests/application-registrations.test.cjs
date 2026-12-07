// Open Backup UI v1.4.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),ts=require('typescript')
const compile=file=>ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText
require.extensions['.ts']=(module,file)=>module._compile(compile(file),file)
const forms=require('../lib/identity/applications.ts')
const service=require('../lib/identity/application-service.ts')
const {registrationOperation}=require('../lib/server/application-operations.ts')
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const viewer={id:uuid(1),name:'Backup Viewer',isBuiltIn:true}
const custom={id:uuid(2),name:'Custom Role 1',isBuiltIn:false}
const admin={id:uuid(3),name:'Backup Administrator',isBuiltIn:true}
const now='2026-01-01T00:00:00Z', expirationTime='2099-12-31T16:30:00Z'
const base={id:uuid(4),name:'Recovery reporting',clientId:'urn:fixture-app',description:'',owner:'operator',roles:[viewer],creationTime:now}
const create={action:'create',name:base.name,description:'',roleIds:[viewer.id],expirationTime,operationId:uuid(5),sourceKey:'a'.repeat(64)}
const page=data=>({pagination:{count:data.length,total:data.length},data})
const secret={secret:'fixture-one-time-value',details:{creationTime:now,expirationTime}}

function managementApi() {
  const {createRequire}=require('node:module'),vm=require('node:vm')
  const file=path.resolve(__dirname,'../lib/server/vbr-applications.ts')
  const localRequire=createRequire(file)
  const states={revision:'1.3-rev3',denied:false,sharedReads:0,fetchCalls:[]}
  const entries=new Map([['veeam_source_id','first']])
  const jar={get:key=>entries.has(key)?{value:entries.get(key)}:undefined}
  const configured=id=>['first','second'].includes(id)?{id,protocol:'https',host:id+'.example.test',port:9419,platform:'vbr'}:null
  const integrations={
    'next/headers':{cookies:async()=>jar},
    './config-store':{configStore:{getById:configured,getVbr:()=>configured('first')}},
    './token-manager':{tokenManager:{getToken:async()=>{states.sharedReads++;return 'shared-fixture'}}},
    './application-operations':{registrationOperation:async(_key,_id,fn)=>fn()},
    '../vbr/compatible-fetch':{resolveForEndpoint:async()=>states.revision},
    './kiosk-http':{readBody:req=>req.json()},
  }
  const fixtureModule={exports:{}}
  const fetch=async(url,options)=>{
    const {method,headers}=options
    states.fetchCalls.push({host:url.hostname,path:url.pathname,method,authorization:headers.Authorization})
    if(url.pathname==='/api/oauth2/token')return Response.json({access_token:'operator-fixture',expires_in:2700})
    if(states.denied)return Response.json({secret:'sensitive-server-response'},{status:403})
    if(url.pathname.endsWith('/roles'))return Response.json(page([viewer]))
    if(url.pathname.endsWith('/applications'))return Response.json(page([{...base,secret:'sensitive-server-response'}]))
    throw Error('Unexpected fixture request')
  }
  vm.runInNewContext(compile(file),{module:fixtureModule,exports:fixtureModule.exports,require:key=>integrations[key]??localRequire(key),URL,URLSearchParams,AbortSignal,fetch})
  const {NextRequest}=require('next/server')
  const endpoint='https://ui.example.test/api/vbr/application-registrations'
  const get=(qs='')=>fixtureModule.exports.readApplications(new NextRequest(endpoint+qs))
  const post=(body,extraHeaders={})=>fixtureModule.exports.changeApplication(new NextRequest(endpoint,{
    method:'POST',headers:{'content-type':'application/json',origin:'https://ui.example.test',...extraHeaders},body:JSON.stringify(body),
  }))
  return {states,entries,get,post}
}

test('shared selection can read sanitized metadata but cannot act as the operator',async()=>{
  const api=managementApi()
  const source=await (await api.get('?view=source')).json()
  assert.equal(api.states.sharedReads,0)
  assert.equal(api.states.fetchCalls.length,0)
  const response=await api.get()
  assert.equal(response.status,200)
  assert.match(response.headers.get('cache-control'),/no-store/)
  const list=await response.json()
  assert.equal(list.canManage,false)
  assert.equal(list.applications.length,1)
  assert.doesNotMatch(JSON.stringify(list),/fixture-one-time|sensitive-server-response/)
  const command={...create,sourceKey:source.sourceKey}
  const denied=await api.post(command)
  assert.equal(denied.status,401)
  assert.equal((await denied.json()).code,'operator_required')
  assert.equal(api.states.sharedReads,1)
  for(const headers of [{origin:''},{origin:'https://other.example.test'},{'sec-fetch-site':'cross-site'}]) {
    assert.equal((await api.post(command,headers)).status,403)
  }
  assert.equal((await api.post({...command,sourceKey:'b'.repeat(64)})).status,409)
  assert.equal((await api.get('?id=invalid')).status,400)
  assert(api.states.fetchCalls.every(c=>c.method==='GET'))
})

test('an operator grant requires VBR administrator permission and binds to a single source',async()=>{
  const api=managementApi()
  const {sourceKey}=await (await api.get('?view=source')).json()
  const login={sourceKey,action:'authorize',username:'sample-operator',password:'fixture-password'}
  api.states.denied=true
  const denied=await api.post(login)
  assert.equal(denied.status,403)
  assert.equal(denied.headers.get('set-cookie'),null)
  assert.doesNotMatch(await denied.text(),/sensitive-server-response/)
  api.states.denied=false
  const allowed=await api.post(login)
  assert.equal(allowed.status,200)
  assert.equal((await allowed.json()).authorized,true)
  const cookie=allowed.cookies.get('obui-vbr-registration-operator')
  assert.equal(cookie.httpOnly,true)
  assert.equal(cookie.secure,true)
  assert.equal(cookie.sameSite,'strict')
  assert.equal(cookie.maxAge,1800)
  assert.equal(cookie.path,'/api/vbr/application-registrations')
  assert.doesNotMatch(cookie.value,/fixture/)
  api.entries.set(cookie.name,cookie.value)
  assert.equal((await (await api.get()).json()).canManage,true)
  assert.equal(api.states.fetchCalls.at(-1).authorization,'Bearer operator-fixture')
  api.entries.set('veeam_source_id','second')
  assert.equal((await (await api.get()).json()).canManage,false)
  assert.equal(api.states.fetchCalls.at(-1).host,'second.example.test')
  assert.equal(api.states.fetchCalls.at(-1).authorization,'Bearer shared-fixture')
  assert.equal((await api.post({...create,sourceKey})).status,409)
  const second=await (await api.get('?view=source')).json()
  assert.equal((await api.post({...create,sourceKey:second.sourceKey})).status,401)
  assert.equal(api.states.fetchCalls.filter(c=>c.method!=='GET' && c.path!=='/api/oauth2/token').length,0)
})

test('older API versions and VBR permission failures are distinct and never issue a mutation',async()=>{
  const api=managementApi()
  const {sourceKey}=await (await api.get('?view=source')).json()
  const command={...create,sourceKey}
  api.states.revision='1.3-rev2'
  const incompatible=await api.post(command,{authorization:'Bearer operator-fixture'})
  assert.equal(incompatible.status,409)
  assert.match(await incompatible.text(),/13\.2/)
  assert.equal(api.states.fetchCalls.length,0)
  api.states.revision=null
  api.states.denied=true
  const denied=await api.post(command,{authorization:'Bearer restricted-fixture'})
  assert.equal(denied.status,403)
  assert.equal((await denied.json()).code,'forbidden')
  assert.equal(api.states.sharedReads,0)
  assert.deepEqual(api.states.fetchCalls.map(c=>c.method),['GET'])
})

test('list paginates real counts, rejects a repeated page, and returns only non-secret application metadata',async()=>{
  const calls=[],rows=await service.listRegistrations(async p=>{
    calls.push(p)
    return {pagination:{total:2,count:1},data:[{...base,id:uuid(calls.length),secret:'unexpected',extra:{password:'sensitive'}}]}
  })
  assert.equal(rows.length,2)
  assert(calls[1].includes('skip=1'))
  assert.doesNotMatch(JSON.stringify(rows),/unexpected|sensitive/)
  await assert.rejects(service.listRegistrations(async()=>({pagination:{total:2, count:1},data:[base]})),{status:409})
})

test('only VBR assignable roles are offered, checked against the source and never mixed',async()=>{
  const roles=async()=>page([viewer,custom,admin,{id:uuid(9),name:'Unknown'}])
  assert.deepEqual((await service.listApplicationRoles(roles)).map(r=>r.id),[viewer.id,custom.id])
  for(const roleIds of [[viewer.id,custom.id],[admin.id],[uuid(99)]]) {
    let writes=0
    await assert.rejects(service.applyRegistrationAction(async(_p,m)=>{if(m)writes++;return roles()},{...create,roleIds}),{status:400})
    assert.equal(writes,0)
  }
})

test('create resolves roles, registers once and sends the chosen expiry only to the returned application',async()=>{
  const calls=[]
  const result=await service.applyRegistrationAction(async(p,m,b)=>{
    calls.push([p,m,b])
    if(!m)return page([viewer])
    return p.endsWith('/secrets')?secret:base
  },create)
  const writes=calls.filter(([,m])=>m)
  assert.deepEqual(writes,[[service.applicationsPath,'POST',{name:base.name,description:'',roles:[{name:viewer.name,id:viewer.id}]}],
    [service.applicationsPath+'/'+base.id+'/secrets','POST',{expirationTime}]])
  assert.deepEqual(result,{id:base.id,clientId:base.clientId,secret:secret.secret,expirationTime})
  assert.equal(forms.registrationAction.safeParse({...create,roleIds:[]}).success,false)
  assert.equal(forms.registrationAction.safeParse({...create,roleIds:[viewer.id,viewer.id]}).success,false)
  assert.equal(forms.registrationAction.safeParse({...create,roleIds:[viewer.id],extraSecret:'no'}).success,false)
  await assert.rejects(service.applyRegistrationAction(()=>assert.fail(),{...create,expirationTime:'2000-01-01T00:00:00Z'}),{status:400})
})

test('a failed or uncertain second step returns the created ID and cannot issue a replacement automatically',async()=>{
  for(const uncertain of [false,true]) {
    const writes=[]
    await assert.rejects(service.applyRegistrationAction(async(p,m)=>{
      if(!m)return page([viewer])
      writes.push(p)
      if(p.endsWith('/secrets'))throw new service.RegistrationError('upstream exception',uncertain?502:400,{uncertain})
      return base
    },create),e=>e.info.id===base.id && e.info.partial && e.info.uncertain===uncertain && !e.message.includes('upstream exception'))
    assert.equal(writes.length,2)
  }
})

test('metadata, role assignment and destructive operations use the reviewed revision and produce useful partial results',async()=>{
  const edit={...create,action:'edit',id:base.id,expectedRevision:service.describeRegistration(base).revision,roleIds:[custom.id],name:'New name'}
  const writes=[]
  const run=async(p,m,b)=>{
    if(!m)return p.includes('/roles?')?page([viewer,custom]):base
    writes.push([p,m,b])
    if(p.endsWith('/roles'))throw new service.RegistrationError('access',403)
  }
  await assert.rejects(service.applyRegistrationAction(run,edit),e=>e.status===403 && e.info.partial && e.info.id===base.id)
  assert.deepEqual(writes.map(([p])=>p),[service.applicationsPath+'/'+base.id,service.applicationsPath+'/'+base.id+'/roles'])
  for(const action of ['rotate','remove','edit'])await assert.rejects(service.applyRegistrationAction(run,{...edit,action,expectedRevision:'b'.repeat(64)}),{status:409})
  assert.equal(writes.length,2)
  const removed=await service.applyRegistrationAction(run,{...edit,action:'remove'})
  assert.deepEqual(removed,{id:base.id})
  assert.equal(writes.at(-1)[1],'DELETE')
  const rotated=await service.applyRegistrationAction(async(p,m)=>!m?base:(assert.equal(p,service.applicationsPath+'/'+base.id+'/secrets'),secret),{...edit,action:'rotate'})
  assert.equal(rotated.secret,secret.secret)
})

test('durable receipts serialize concurrent edits, never replay a lost response and contain no credentials',async(t)=>{
  const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'obui-app-test-'))
  t.after(()=>fs.promises.rm(dir,{recursive:true,force:true}))
  let release,started,writes=0
  const began=new Promise(resolve=>{started=resolve})
  const first=registrationOperation(create.sourceKey,create.operationId,async()=>{
    writes++;started();await new Promise(resolve=>{release=resolve});return secret
  },dir)
  await began
  await assert.rejects(registrationOperation(create.sourceKey,uuid(6),()=>assert.fail(),dir),{status:409})
  release()
  assert.equal((await first).secret,secret.secret)
  await assert.rejects(registrationOperation(create.sourceKey,create.operationId,()=>assert.fail(),dir),{status:409})
  await assert.rejects(registrationOperation(create.sourceKey,uuid(7),async()=>{writes++;throw Error('uncertain upstream write')},dir))
  await assert.rejects(registrationOperation(create.sourceKey,uuid(7),()=>assert.fail(),dir),{status:409})
  const [receipt]=await fs.promises.readdir(dir)
  assert.doesNotMatch(await fs.promises.readFile(path.join(dir,receipt),'utf8'),/fixture|secret|password|uncertain/)
  assert.equal(writes,2)
})
