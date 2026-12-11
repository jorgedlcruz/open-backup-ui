// Open Backup UI v1.5.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),ts=require('typescript')
const {NextRequest}=require('next/server')
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,file)
const {consoleCookie,issueConsoleTicket,releaseConsoleTicket,consoleTicket}=require('../lib/server/console-tickets.ts')
const {configStore}=require('../lib/server/config-store.ts')
const {consoleGate}=require('../lib/server/console-gate.ts')
const {authenticateConsole}=require('../lib/server/console-session.ts')
const origin=new URL('http://127.0.0.1:3136')
const source={id:'fixture',platform:'vbr',name:'Fixture',host:'vbr.example.test',port:9419,protocol:'https'}
const app={method:'application',sourceId:source.id,clientId:'urn:fixture:client',clientSecret:'fixture'}
const user={method:'password',sourceId:source.id,username:'operator',password:'fixture'}
const empty={get:()=>undefined}

test('LAN preview requires sign-in unless the launcher attests this individual loopback request', async t => {
  const { AsyncLocalStorage } = require('node:async_hooks')
  const { consoleSignInEnabled } = require('../lib/server/console-tickets.ts')
  const previousMode = process.env.OPEN_BACKUP_UI_CONSOLE_AUTH
  const previousStore = process.obuiLocalPreviewRequest
  t.after(() => {
    if (previousMode === undefined) delete process.env.OPEN_BACKUP_UI_CONSOLE_AUTH
    else process.env.OPEN_BACKUP_UI_CONSOLE_AUTH = previousMode
    if (previousStore === undefined) delete process.obuiLocalPreviewRequest
    else process.obuiLocalPreviewRequest = previousStore
  })
  process.env.OPEN_BACKUP_UI_CONSOLE_AUTH = 'lan'
  delete process.obuiLocalPreviewRequest
  assert.equal(consoleSignInEnabled(), true)
  const store = process.obuiLocalPreviewRequest = new AsyncLocalStorage()
  await Promise.all([true, false].map(direct => store.run(direct, async () => {
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(consoleSignInEnabled(), !direct)
  })))
  process.env.OPEN_BACKUP_UI_CONSOLE_AUTH = 'true'
  assert.equal(store.run(true, consoleSignInEnabled), true)
})

test('saved application recovery binds to the selected VBR grant and rejects account or endpoint changes',async t=>{
  const {usesVbrApplication,requireVbrApplication}=require('../lib/server/selected-vbr-application.ts')
  const {tokenManager}=require('../lib/server/token-manager.ts')
  const previous=process.env.OPEN_BACKUP_UI_CONSOLE_AUTH
  delete process.env.OPEN_BACKUP_UI_CONSOLE_AUTH
  t.after(()=>{if(previous!==undefined)process.env.OPEN_BACKUP_UI_CONSOLE_AUTH=previous})
  const application={...source,authMethod:'application',username:'urn:fixture:app',password:'fixture-secret'}
  const jar={get:name=>({value:name==='veeam_source_id'?source.id:'stale-browser-token'})}
  let selected=application,token='grant',duringRead
  t.mock.method(configStore,'getById',(id,includePassword)=>id===source.id?{...selected,password:includePassword?selected.password:undefined}:null)
  t.mock.method(tokenManager,'getToken',async id=>{assert.equal(id,source.id);duringRead?.();return token})
  assert.equal(usesVbrApplication(jar),true)
  assert.equal(usesVbrApplication(empty),false)
  const initial=await requireVbrApplication(jar)
  assert.equal(initial.identity.clientId,application.username)
  assert.equal(initial.token,'grant')
  assert.equal(initial.target.origin,'https://vbr.example.test:9419')
  assert.equal((await requireVbrApplication(jar)).sessionId,initial.sessionId)
  token='renewed';assert.notEqual((await requireVbrApplication(jar)).sessionId,initial.sessionId)
  token=null;await assert.rejects(requireVbrApplication(jar),{status:401})
  token='grant';duringRead=()=>{selected={...application,password:'rotated'}}
  await assert.rejects(requireVbrApplication(jar),{status:409})
  duringRead=()=>{selected={...application,host:'changed.example.test'}}
  await assert.rejects(requireVbrApplication(jar),{status:409})
  selected={...application,authMethod:'password'}
  assert.equal(usesVbrApplication(jar),false)
  await assert.rejects(requireVbrApplication(jar),{status:403})
  await assert.rejects(requireVbrApplication(empty),{status:403})
})

test('application and limited password grants are scoped, and full console requires native administrator proof',async t=>{
  t.mock.method(configStore,'getVbr',()=>source)
  const calls=[]
  let administrator=false
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    calls.push([url.pathname,init])
    if(url.pathname==='/api/oauth2/token')return Response.json({access_token:'native',expires_in:900})
    assert.equal(url.pathname,'/api/v1/security/applications')
    assert.equal(new Headers(init.headers).get('authorization'),'Bearer native')
    return administrator?Response.json({data:[],pagination:{total:0}}):new Response(null,{status:403})
  })
  const application=await authenticateConsole(app,origin)
  assert.equal(application.identity.kind,'application');assert.equal(calls.length,1)
  assert.equal(calls[0][1].body.toString(),'grant_type=client_credentials')
  assert.equal(Buffer.from(new Headers(calls[0][1].headers).get('authorization').split(' ')[1],'base64').toString(),'urn%3Afixture%3Aclient:fixture')
  assert.equal((await authenticateConsole(user,origin)).identity.kind,'restricted')
  administrator=true
  assert.equal((await authenticateConsole(user,origin)).identity.kind,'operator')
  assert.equal((await authenticateConsole(app,origin)).identity.kind,'application')
  await assert.rejects(authenticateConsole({...app,sourceId:'another-source'},origin),{status:409})
})

test('normal console checks the principal on pages and API reads, independent of saved source cookies',t=>{
  const previous=process.env.OPEN_BACKUP_UI_CONSOLE_AUTH
  process.env.OPEN_BACKUP_UI_CONSOLE_AUTH='true'
  t.after(()=>{if(previous===undefined)delete process.env.OPEN_BACKUP_UI_CONSOLE_AUTH;else process.env.OPEN_BACKUP_UI_CONSOLE_AUTH=previous})
  let active=source
  t.mock.method(configStore,'getVbr',()=>active)
  const state={identity:{kind:'application',method:'application',clientId:app.clientId,source:source.name,sourceId:source.id,expiresAt:Date.now()+30000},origin:origin.origin,sourceUrl:'https://vbr.example.test:9419',token:'native'}
  const key=issueConsoleTicket(state,empty),cookie=consoleCookie(origin)+'='+key
  const visit=(path,method='GET',extra={})=>consoleGate(new NextRequest(new URL(path,origin),{method,headers:{host:origin.host,...extra}}),origin)
  const login=visit('/settings')
  assert.equal(new URL(login.headers.get('x-middleware-rewrite')).pathname,'/api/console/sign-in')
  const redirect=require('../app/api/console/sign-in/route.ts').GET()
  assert.equal(redirect.status,307);assert.equal(redirect.headers.get('location'),'/connect')
  assert.equal(visit('/api/vbr/application-registrations','GET',{cookie:'veeam_source_id=fixture'}).status,401)
  const scoped=visit('/overview','GET',{cookie:cookie+'; veeam_source_id=fixture',authorization:'Bearer other'})
  assert.equal(new URL(scoped.headers.get('x-middleware-rewrite')).pathname,'/application-console/pulse')
  assert.equal(scoped.headers.get('x-middleware-request-cookie'),cookie)
  assert.equal(scoped.headers.get('x-middleware-request-authorization'),null)
  assert.equal(visit('/api/console/recovery','POST',{cookie}).status,200)
  assert.equal(visit('/api/console/records','DELETE',{cookie}).status,403)
  assert.equal(visit('/api/vbr/application-registrations','POST',{cookie}).status,403)
  assert.equal(visit('/application-console/pulse','GET',{cookie}).status,404)
  active={...source,host:'changed.example.test'}
  assert.equal(visit('/api/console/records','GET',{cookie}).status,401)
  const jar={get:()=>({value:key})}
  assert.equal(consoleTicket(jar,new URL('http://localhost:3136')),null)
  releaseConsoleTicket(jar,origin)
  assert.equal(consoleTicket(jar,origin),null)
})
