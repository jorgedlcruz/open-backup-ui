// Open Backup UI v1.4.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const ts = require('typescript')
const { spawnSync } = require('node:child_process')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,filename)
const {authorizeMcpClient, authorizedMcpAdmin, describeMcpState, readMcpState, updateMcp} = require('../lib/server/mcp-access.ts')
const {checkMcpOrigin,boundedJson} = require('../lib/server/mcp-http.ts')
const project = path.resolve(__dirname,'..')
const scopes = () => [{id:'test-source',platform:'vbr',binding:'a'.repeat(64)}]
const issue = {action:'issue',name:'Reporting',sourceIds:['test-source']}
function settingsRoute(overrides={}) {
  const deps={
    'node:crypto':require('node:crypto'),
    '@/lib/server/mcp-access':require('../lib/server/mcp-access.ts'),
    '@/lib/server/mcp-http':require('../lib/server/mcp-http.ts'),
    '@/lib/server/mcp-console':require('../lib/server/mcp-console.ts'),
    '@/lib/server/mcp-sources':{grantableSources:async()=>[],resolveScopes:scopes},...overrides,
  }
  const filename=path.join(project,'app/api/settings/mcp/route.ts'), exports={}
  const compiled=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  require('node:vm').runInNewContext(compiled,{exports,require:id=>deps[id],Headers,Response,Date})
  return exports
}
function isolatedClock(t) {
  const cwd = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(),'open-backup-mcp-expiry-'))
  process.chdir(temp)
  t.after(() => { process.chdir(cwd); fs.rmSync(temp,{recursive:true,force:true}) })
  const clock={now:Date.UTC(2026,0,1)}
  t.mock.method(Date,'now',()=>clock.now)
  return clock
}

test('admin codes and client keys have separate scopes and survive a restart through hashes only', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'open-backup-mcp-'))
  const cwd = process.cwd()
  process.chdir(temp)
  try {
    assert.equal((await readMcpState()).enabled,false)
    await assert.rejects(authorizeMcpClient(''), {status:404})
    const created = spawnSync(process.execPath,[path.join(project,'scripts/mcp-authorize.cjs')],{cwd:temp,encoding:'utf8'})
    assert.equal(created.status,0)
    const code = created.stdout.trim().split(/\r?\n/).pop()
    assert.equal(await authorizedMcpAdmin(code),true)
    assert.equal(await authorizedMcpAdmin(code+'x'),false)
    assert.equal(fs.readFileSync('data/mcp/admin.json','utf8').includes(code),false)
    await updateMcp({action:'enable'},scopes)
    const {state,token} = await updateMcp({action:'issue',name:'Reporting',sourceIds:['test-source']},scopes)
    assert.equal(await authorizedMcpAdmin(token),false)
    await assert.rejects(authorizeMcpClient('Bearer '+code),{status:401})
    const grant = await authorizeMcpClient('Bearer '+token)
    assert.deepEqual(grant.sources,scopes())
    assert.equal(fs.readFileSync('data/mcp/settings.json','utf8').includes(token),false)
    assert.equal(describeMcpState(state,false).keys.length,0)
    assert.equal('hash' in describeMcpState(state,true).keys[0],false)
    await updateMcp({action:'revoke',id:grant.id},scopes)
    await assert.rejects(authorizeMcpClient('Bearer '+token), {status:401})
    const next = await updateMcp({action:'issue',name:'Reader',sourceIds:['test-source']},scopes)
    await updateMcp({action:'disable'},scopes)
    await updateMcp({action:'enable'},scopes)
    await assert.rejects(authorizeMcpClient('Bearer '+next.token), {status:401})
    const admin = JSON.parse(fs.readFileSync('data/mcp/admin.json','utf8'))
    fs.writeFileSync('data/mcp/admin.json',JSON.stringify({...admin,until:0}))
    assert.equal(await authorizedMcpAdmin(code),false)
  } finally { process.chdir(cwd); fs.rmSync(temp,{recursive:true,force:true}) }
})

test('new clients have a finite lifetime, including old issue calls and the exact expiry instant', async t => {
  const clock=isolatedClock(t)
  await updateMcp({action:'enable'},scopes)
  for (const invalid of [null,0,59,60.5,31536001,'3600']) await assert.rejects(updateMcp({...issue,lifetimeSeconds:invalid},scopes),{status:400})
  for (const seconds of [60,86400,31536000,undefined]) {
    const {state,token,tokenId,expiresAt}=await updateMcp({...issue,lifetimeSeconds:seconds},scopes)
    const expected=clock.now+(seconds ?? 30*86400)*1000
    assert.equal(expiresAt,new Date(expected).toISOString())
    assert.equal(describeMcpState(state,true).serverTime,new Date(clock.now).toISOString())
    assert.equal(describeMcpState(state,true).keys.at(-1).expiresAt,expiresAt)
    assert.equal(describeMcpState(state,true).keys.at(-1).id,tokenId)
    const auth='Bearer '+token
    clock.now=expected-1
    const grant=await authorizeMcpClient(auth)
    clock.now=expected
    await assert.rejects(authorizeMcpClient(auth),{status:401})
    assert.ok(describeMcpState(await readMcpState(),true).keys.some(k=>k.id===grant.id))
    await updateMcp({action:'revoke',id:grant.id},scopes)
    assert.equal((await readMcpState()).keys.length,0)
  }
})
test('legacy keys survive time changes and expired entries do not consume an active key slot', async t => {
  const clock=isolatedClock(t)
  const file='data/mcp/settings.json'
  const {randomUUID,randomBytes}=require('node:crypto')
  await updateMcp({action:'enable'},scopes)
  const {state,token}=await updateMcp(issue,scopes)
  const original=state.keys[0]
  delete original.expiresAt
  fs.writeFileSync(file,JSON.stringify(state))
  clock.now+=2*365*86400*1000
  assert.equal((await authorizeMcpClient('Bearer '+token)).expiresAt,null)
  assert.equal(describeMcpState(await readMcpState(),true).keys[0].expiresAt,null)
  const copy=expiresAt=>({...original,id:randomUUID(),hash:randomBytes(32).toString('hex'),expiresAt})
  state.keys.push(...Array.from({length:62},()=>copy(null)),...Array.from({length:65},()=>copy(new Date(clock.now).toISOString())))
  fs.writeFileSync(file,JSON.stringify(state))
  // Two requests contend for the one remaining slot. The winning write retains all expired rows for management.
  const results=await Promise.allSettled([updateMcp(issue,scopes),updateMcp(issue,scopes)])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(results.find(r=>r.status==='rejected').reason.status,409)
  assert.equal((await readMcpState()).keys.length,129)
  await assert.rejects(updateMcp(issue,scopes),{status:409})
  await updateMcp({action:'revoke',id:original.id},scopes)
  await assert.rejects(authorizeMcpClient('Bearer '+token),{status:401})
})
test('a report assembled across the expiry boundary is rejected before any of its content is returned', async t => {
  const clock=isolatedClock(t)
  await updateMcp({action:'enable'},scopes)
  const {token,expiresAt}=await updateMcp({...issue,lifetimeSeconds:60},scopes)
  const protectedText='fixture-result-produced-before-expiry'
  const mocks={
    '@/lib/server/mcp-access':require('../lib/server/mcp-access.ts'),
    '@/lib/server/mcp-http':require('../lib/server/mcp-http.ts'),
    '@/lib/server/mcp-sources':{grantedContext:()=>({})},
    '@/lib/server/mcp-protocol':{supportedProtocols:['2025-11-25'],handleMcpMessage:async()=>{
      const response=Response.json({result:protectedText})
      clock.now=Date.parse(expiresAt)
      return response
    }},
  }
  const filename=path.join(project,'app/api/mcp/route.ts'), exports={}
  const compiled=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  require('node:vm').runInNewContext(compiled,{exports,require:id=>mocks[id],Response})
  const request=new Request('http://127.0.0.1:3131/api/mcp',{method:'POST',headers:{host:'127.0.0.1:3131','Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call'})})
  const response=await exports.POST(request)
  assert.equal(response.status,401)
  assert.equal((await response.text()).includes(protectedText),false)
})
test('Settings identifies the exact new key when two clients have the same display name', async t => {
  const clock=isolatedClock(t)
  await updateMcp({action:'enable'},scopes)
  const earlier=await updateMcp(issue,scopes)
  const api=settingsRoute({
    '@/lib/server/mcp-access':{...require('../lib/server/mcp-access.ts'),authorizedMcpAdmin:async()=>true},
  })
  const origin='http://127.0.0.1:3131'
  const response=await api.POST(new Request(origin+'/api/settings/mcp',{method:'POST',headers:{host:'127.0.0.1:3131',origin,'x-mcp-admin-token':'fixture-admin','content-type':'application/json'},body:JSON.stringify({...issue,lifetimeSeconds:3600})}))
  assert.equal(response.status,200)
  const body=await response.json()
  assert.equal(body.serverTime,new Date(clock.now).toISOString())
  assert.equal(body.expiresAt,new Date(clock.now+3600_000).toISOString())
  assert.notEqual(body.tokenId,earlier.tokenId)
  assert.equal(body.keys.filter(k=>k.name===issue.name).length,2)
  assert.equal((await authorizeMcpClient('Bearer '+body.token)).id,body.tokenId)
  assert.equal(body.keys.find(k=>k.id===body.tokenId).expiresAt,body.expiresAt)
})
test('local console proof establishes a rolling browser session and disable invalidates all tabs and pending authorizations', async t => {
  const clock=isolatedClock(t), api=settingsRoute(), old=process.env.PORT
  process.env.PORT='3131'
  t.after(()=>{if(old===undefined) delete process.env.PORT;else process.env.PORT=old})
  const address='http://127.0.0.1:3131'
  async function app(command,{cookie='',agent='fixture-browser',headers={},origin=address}={}) {
    const request=new Request(address+'/api/settings/mcp',{method:command?'POST':'GET',headers:{
      host:'127.0.0.1:3131','user-agent':agent,cookie,origin,'content-type':'application/json','x-mcp-console':'1',...headers,
    },body:command?JSON.stringify(command):undefined})
    const response=await (command?api.POST:api.GET)(request)
    return {status:response.status,data:await response.json(),cookies:response.headers.getSetCookie()}
  }
  const first=await app()
  assert.equal(first.data.authorized,false);assert.equal(first.data.localConsole,true);assert.deepEqual(first.cookies,[])
  assert.equal((await app({action:'enable'})).status,403)
  assert.equal((await app({action:'challenge'},{origin:'https://external.invalid'})).status,403)
  assert.equal((await app({action:'challenge'},{headers:{'x-mcp-console':''}})).status,403)
  assert.equal((await app({action:'challenge'},{headers:{'x-forwarded-for':'198.51.100.8'}})).status,403)

  async function proof() {
    const challenge=await app({action:'challenge'})
    assert.equal(challenge.status,200)
    const {url,challenge:id}=challenge.data.localConsole
    assert.equal(new URL(url).hostname,'127.0.0.1')
    assert.notEqual(new URL(url).origin,address)
    const cookie=challenge.cookies[0].split(';')[0]
    assert.match(challenge.cookies[0],/HttpOnly; SameSite=Strict/)
    const issue=(origin,additional={})=>fetch(url,{method:'POST',headers:{origin,'content-type':'application/json',...additional},body:JSON.stringify({challenge:id})})
    assert.equal((await issue('https://external.invalid')).status,403)
    assert.equal((await issue(address,{'x-forwarded-for':'127.0.0.1'})).status,403)
    const preflight=await fetch(url,{method:'OPTIONS',headers:{origin:address,'access-control-request-method':'POST'}})
    assert.equal(preflight.status,204)
    assert.equal(preflight.headers.get('access-control-allow-origin'),address)
    const response=await issue(address)
    assert.equal(response.status,200);assert.equal(response.headers.get('access-control-allow-origin'),address)
    assert.equal((await issue(address)).status,403)
    return {cookie,proof:(await response.json()).proof}
  }
  async function authorize() {
    const p=await proof()
    assert.equal((await app({action:'authorize',proof:p.proof})).status,403)
    assert.equal((await app({action:'authorize',proof:p.proof},{cookie:p.cookie,agent:'other'})).status,403)
    const session=await app({action:'authorize',proof:p.proof},{cookie:p.cookie})
    assert.equal(session.status,200);assert.equal(session.data.authorized,true)
    assert.equal((await app({action:'authorize',proof:p.proof},{cookie:p.cookie})).status,403)
    const issued=session.cookies.find(c=>c.startsWith('obui_mcp_management_'))
    assert.match(issued,/HttpOnly; SameSite=Strict/)
    return issued.split(';')[0]
  }
  const cookie=await authorize(),second=await authorize()
  assert.equal((await app({action:'enable'},{cookie})).data.enabled,true)
  assert.equal((await app(undefined,{cookie,agent:'unrelated'})).data.authorized,false)
  const issued=await app(issue,{cookie})
  assert.equal(issued.status,200)
  const until=Date.parse(issued.data.sessionExpiresAt)
  clock.now+=10*60000
  const refreshed=await app(undefined,{cookie})
  assert.ok(Date.parse(refreshed.data.sessionExpiresAt)>until)
  const stale=await proof()
  const disabled=await app({action:'disable'},{cookie})
  assert.equal(disabled.data.enabled,false);assert.equal(disabled.data.authorized,false)
  assert.equal((await app(undefined,{cookie:second})).data.authorized,false)
  assert.equal((await app({action:'enable'},{cookie:second})).status,403)
  assert.equal((await app({action:'authorize',proof:stale.proof},{cookie:stale.cookie})).status,403)
  await assert.rejects(authorizeMcpClient('Bearer '+issued.data.token),{status:404})
  assert.equal((await app({action:'enable'},{cookie:await authorize()})).data.enabled,true)
  await assert.rejects(authorizeMcpClient('Bearer '+issued.data.token),{status:401})
  const disposable=await authorize()
  assert.equal((await app({action:'lock'},{cookie:disposable})).data.authorized,false)
  assert.equal((await app(undefined,{cookie:disposable})).data.authorized,false)
  const expires=await authorize()
  clock.now+=30*60000
  assert.equal((await app(undefined,{cookie:expires})).data.authorized,false)
})
test('Settings accepts local same-origin requests and the JSON transport bounds the body', async () => {
  const address = 'http://127.0.0.1:3131'
  const local = new Request(address,{headers:{host:'127.0.0.1:3131',origin:address}})
  assert.equal(checkMcpOrigin(local,true),address+'/api/mcp')
  assert.throws(()=>checkMcpOrigin(new Request(address,{headers:{host:'127.0.0.1:3131'}}),true),{status:403})
  assert.throws(()=>checkMcpOrigin(new Request(address,{headers:{host:'other.invalid'}})),{status:403})
  const message = new Response(JSON.stringify({page:1}),{headers:{'Content-Type':'application/json'}})
  assert.deepEqual(await boundedJson(message,100),{page:1})
  await assert.rejects(boundedJson(new Response('12345',{headers:{'Content-Type':'application/json'}}),4),{status:413})
})

test('a remote TLS gateway identifies the deployment, while a remote admin must authenticate independently', async t => {
  isolatedClock(t)
  const api=settingsRoute(), origin='https://backup.example.test'
  const proxy=require('node:crypto').randomBytes(32).toString('hex')
  const credential=require('node:crypto').randomBytes(32).toString('hex')
  const config={OPEN_BACKUP_MCP_ORIGIN:origin,OPEN_BACKUP_MCP_PROXY_TOKEN:proxy,OPEN_BACKUP_MCP_ADMIN_TOKEN:credential}
  for (const [key,value] of Object.entries(config)) {
    const original=process.env[key]
    process.env[key]=value
    t.after(()=>{if(original===undefined)delete process.env[key];else process.env[key]=original})
  }
  async function send(action,extra={}) {
    const request=new Request(origin+'/api/settings/mcp',{method:action?'POST':'GET',headers:{
      host:'backup.example.test',origin,'x-forwarded-for':'192.0.2.100','x-forwarded-proto':'https','x-mcp-proxy-token':proxy,
      'user-agent':'operator-browser','content-type':'application/json',...extra,
    },body:action?JSON.stringify({action}):undefined})
    return (action?api.POST:api.GET)(request)
  }
  const publicState=await(await send()).json()
  assert.equal(publicState.localConsole,false)
  assert.equal(publicState.authorized,false)
  assert.equal((await send('challenge',{'x-mcp-console':'1'})).status,403)
  assert.equal((await send('enable')).status,403)
  assert.equal((await send(undefined,{'x-mcp-admin-token':'incorrect'})).status,403)
  assert.equal((await send(undefined,{'x-mcp-admin-token':credential,'x-mcp-proxy-token':''})).status,403)
  const unlocked=await send(undefined,{'x-mcp-admin-token':credential})
  assert.equal((await unlocked.json()).authorized,true)
  const session=unlocked.headers.getSetCookie()[0]
  assert.match(session,/HttpOnly; SameSite=Strict; Secure/)
  const cookie=session.split(';')[0]
  assert.equal((await(await send('enable',{cookie})).json()).enabled,true)
  assert.equal((await(await send('disable',{cookie})).json()).authorized,false)
  assert.equal((await send('enable',{cookie})).status,403)
})

test('MCP negotiates versions, acknowledges notifications and discovers only the granted tools', async () => {
  const {handleMcpMessage} = require('../lib/server/mcp-protocol.ts')
  const context = {sources:['vbr'],read:async()=>{ throw new Error('Unexpected source request') }}
  const send = (method,params) => handleMcpMessage({jsonrpc:'2.0',id:1,method,params},context,'test-grant')
  const handshake = await (await send('initialize',{protocolVersion:'2025-06-18',clientInfo:{name:'test',version:'1'},capabilities:{}})).json()
  assert.equal(handshake.result.protocolVersion,'2025-06-18')
  assert.equal(handshake.result.serverInfo.version,require('../package.json').version)
  assert.equal(handshake.result.capabilities.tools.listChanged,false)
  const ack = await handleMcpMessage({jsonrpc:'2.0',method:'notifications/initialized'},context,'test-grant')
  assert.equal(ack.status,202)
  assert.equal(await ack.text(),'')
  const listed = await (await send('tools/list',{})).json()
  assert.ok(listed.result.tools.some(tool=>tool.name==='list_jobs'))
  assert.ok(!listed.result.tools.some(tool=>tool.name==='list_alarms'))
  const view = await (await send('tools/call',{name:'list_views',arguments:{}})).json()
  assert.ok(JSON.parse(view.result.content[0].text))
  const invalid = await (await send('tools/call',{name:'unknown_tool',arguments:{}})).json()
  assert.equal(invalid.error.code,-32602)
  assert.equal((await (await send('other',{})).json()).error.code,-32601)
})

test('a granted read uses the selected source and rechecks its account before returning the data', async () => {
  const sourceFile = path.join(project,'lib/server/mcp-sources.ts')
  const real = require('node:module').createRequire(sourceFile)
  const source = {id:'source-one',platform:'vbr',host:'test.invalid',port:9419,protocol:'https',username:'reader',password:'fixture'}
  let grant, requestCount=0, changeDuringRead=false
  const mocks = {
    'next/headers':{}, './data-sources':{}, './token-manager':{},
    './config-store':{configStore:{getById:id=>id===source.id ? source : null}},
    './mcp-access':{McpError:require('../lib/server/mcp-access.ts').McpError,authorizeMcpClient:async()=>grant},
  }
  const exports = {}
  const fetch = async (url, options) => {
    requestCount++
    assert.equal(url.origin,'http://127.0.0.1:3131')
    assert.equal(url.pathname,'/api/vbr/pulse-summary')
    assert.match(options.headers.Cookie,/veeam_source_id=source-one/)
    assert.doesNotMatch(options.headers.Cookie,/unrelated|private-key/)
    assert.equal(options.headers.Authorization,undefined)
    if (changeDuringRead) source.username='different-account'
    return Response.json({rows:[1]})
  }
  const compiled=ts.transpileModule(fs.readFileSync(sourceFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  require('node:vm').runInNewContext(compiled,{exports,require:id=>id in mocks ? mocks[id] : real(id), URL,AbortSignal,fetch,process:{env:{PORT:'3131'}}})
  const scopes=exports.resolveScopes([source.id],[{id:source.id,platform:'vbr'}])
  grant={id:'grant',sources:scopes}
  const request=new Request('http://localhost:3131/api/mcp',{headers:{Authorization:'Bearer private-key',Cookie:'unrelated=ignored'}})
  const context=exports.grantedContext(grant,request)
  assert.deepEqual(await context.read('vbr',{path:'/api/vbr/pulse-summary'}),{rows:[1]})
  await assert.rejects(context.read('vbm',{path:'/api/vbm/pulse-summary'}),{status:403})
  assert.equal(requestCount,1)
  source.authMethod='application'
  // Changing only the grant type changes the VBR principal, even if its identifier matches.
  await assert.rejects(context.read('vbr',{path:'/api/vbr/pulse-summary'}),{status:403})
  const applicationScopes=exports.resolveScopes([source.id],[{id:source.id,platform:'vbr'}])
  assert.notEqual(applicationScopes[0].binding,scopes[0].binding)
  grant={id:'app-grant',sources:applicationScopes}
  const appContext=exports.grantedContext(grant,request)
  assert.deepEqual(await appContext.read('vbr',{path:'/api/vbr/pulse-summary'}),{rows:[1]})
  source.authMethod='password'
  await assert.rejects(appContext.read('vbr',{path:'/api/vbr/pulse-summary'}),{status:403})
  assert.equal(requestCount,2)
  grant={id:'grant',sources:scopes}
  changeDuringRead=true
  await assert.rejects(context.read('vbr',{path:'/api/vbr/pulse-summary'}),{status:403})
  assert.equal(exports.grantedContext(grant,request).sources.length,0)
})
