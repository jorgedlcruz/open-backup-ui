// Open Backup UI v1.6.0
const fs=require('node:fs'),ts=require('typescript'),vm=require('node:vm')
require.extensions['.ts']=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText,filename)
const {test}=require('node:test'),assert=require('node:assert/strict')
const m=require('../lib/data-sources/model.ts'),p=require('../lib/data-sources/probe.ts')
const {ConnectionChecks}=require('../lib/data-sources/connection-summary.ts')
const serverInfo={vbrId:'vbr-test',name:'server',buildVersion:'13.2.0.2411'}
const now=Date.parse('2026-10-23T20:00:00Z'),reply=(status,data)=>({status,ok:status>=200 && status<300,json:async()=>data})
test('workspace navigation recognizes saved, selected and legacy connections independently for each product',()=>{
  const jar=values=>({get:name=>values[name] ? {value:values[name]} : undefined})
  assert.deepEqual(m.workspaceConnections(jar({veeam_vbr_token:'first chunk','veeam_vbr_token.1':'last chunk',veeam_vb365_source_id:'tenant'}),{}),
    {vbr:true,vb365:true,vbazure:false,vro:false,one:false})
  assert.deepEqual(m.workspaceConnections(jar({}),{},[{platform:'vb365'}]),{vbr:false,vb365:true,vbazure:false,vro:false,one:false})
  assert.deepEqual(m.workspaceConnections(jar({veeam_vbazure_source_id:'az'}),{}),{vbr:false,vb365:false,vbazure:true,vro:false,one:false})
  assert.equal(m.workspaceConnections(jar({veeam_vbr_token_url:'https://backup.example'}),{}).vbr,false)
  assert.equal(m.workspaceConnections(jar({}),{VBR_API_URL:'https://backup.example'}).vbr,true)
})
const row=(patch={})=>({id:'source-a',type:'vbr',name:'Primary',url:'https://backup.test:9419',username:'admin',hasCredentials:true,managed:'saved',selected:false,health:{...m.unchecked('vbr'),connection:'reachable',authentication:'verified',api:'verified',checkedAt:new Date(now).toISOString(),latencyMs:0,...patch}})
test('endpoints normalize case, default ports and trailing slash while preserving explicit ports',()=>{assert.equal(m.endpoint('https://BACKUP.test:443/').url,'https://backup.test');assert.equal(m.endpoint('http://backup.test:9419').port,9419);assert.equal(m.endpoint('https://[::1]:9419').host,'[::1]')})
test('unsafe or ambiguous endpoint input is rejected without throwing out of validation',()=>{for(const url of ['file:///etc/passwd','https://user:secret@host.test','https://host.test/api','https://host.test/?token=secret','https://host.test/#data','https://host.test:99999','invalid'])assert.equal(m.sourceInput.safeParse({type:'vbr',name:'name',url}).success,false)})
test('platform aliases normalize without duplicating ONE and unsupported types fail',()=>{assert.equal(m.normalizePlatform('veeam-one'),'one');assert.throws(()=>m.normalizePlatform('invalid'))})
test('source schemas reject injected credentials, IDs and incomplete sign-ins',()=>{assert.equal(m.sourceInput.safeParse({type:'vbr',name:'A',url:'https://host.test',password:'secret'}).success,false);assert.equal(m.sourceId.safeParse('../source').success,false);assert.equal(m.connectInput.safeParse({username:'admin'}).success,false);assert.equal(m.connectInput.safeParse({}).success,true)})
test('unchecked sources never become healthy from stored credentials or selection',()=>{const r={...row(),selected:true,health:m.unchecked('vbr')};assert.equal(m.matches(r,'unknown',now),true);assert.equal(m.matches(r,'attention',now),true)})
test('five-minute evidence freshness handles exact boundaries and future clocks',()=>{assert.equal(m.stale(row(),now+300000),false);assert.equal(m.stale(row(),now+300001),true);assert.equal(m.stale(row({checkedAt:new Date(now+60001).toISOString()}),now),true)})
test('permission errors are separated from network outages and compatibility',()=>{const r=row({authentication:'forbidden',httpStatus:403,api:'unchecked'});assert.equal(m.matches(r,'authentication',now),true);assert.equal(m.matches(r,'connection',now),false);assert.equal(m.matches(r,'api',now),false)})
test('reachable service failures remain connection issues',()=>assert.equal(m.matches(row({httpStatus:503,api:'unknown'}),'connection',now),true))
test('combined query platform origin and issue filters preserve zero latency',()=>{const a=row(),b={...row({connection:'unreachable'}),id:'b',type:'vb365',name:'Cloud',managed:'environment'};assert.deepEqual(m.filterRows([a,b],{...m.emptyFilters,platform:'vb365',managed:'environment',query:'cloud',issue:'connection'},now).map(r=>r.id),['b']);assert.equal(m.filterRows([a],{...m.emptyFilters,sort:'latency'},now)[0].health.latencyMs,0)})
test('VBR check separates verified API revision from returned product build',async()=>{const h=await p.probe('vbr',async()=>reply(200,{...serverInfo,buildVersion:'13.1.0.411',name:'server',platform:'Windows',password:'secret'}),true,()=>now);assert.equal(h.apiVersion,'1.3-rev2');assert.equal(h.productVersion,'13.1.0.411');assert.equal(h.authentication,'verified');assert.equal(h.latencyMs,0);assert.doesNotMatch(JSON.stringify(h),/secret/)})
test('all v13 health probes use the highest accepted revision and stop on unrelated errors',async()=>{
  const ordered=['1.3-rev3','1.3-rev2','1.3-rev1','1.3-rev0']
  const unsupported={errorCode:'NotImplemented',message:'Unsupported RESTAPI version. The following versions are supported: v1.3-rev0'}
  for(const [index,max] of ordered.entries()){
    const attempts=[]
    const health=await p.probe('vbr',async(_,revision)=>{
      attempts.push(revision)
      return revision===max ? reply(200,serverInfo) : reply(501,unsupported)
    },true,()=>now)
    assert.deepEqual(attempts,ordered.slice(0,index+1))
    assert.equal(health.apiVersion,max)
  }
  for(const [code,body] of [[401,unsupported],[403,unsupported],[400,{message:'Invalid query'}],[406,{}],[501,{errorCode:'NotImplemented',message:'Unavailable feature'}],[502,unsupported],[200,{buildVersion:'13.2.0.2411'}],[200,{...serverInfo,buildVersion:'12.3.0.310'}]]){
    let calls=0
    const h=await p.probe('vbr',async()=>{calls++;return reply(code,body)},true,()=>now)
    assert.equal(calls,1)
    assert.equal(h.apiVersion,null)
  }
  for(const [index,buildVersion] of ['13.2.0.2411','13.1.0.411','13.0.1.180','13.0.0.4967'].entries()){
    const h=await p.probe('vbr',async()=>reply(200,{...serverInfo,buildVersion}),true,()=>now)
    assert.equal(h.apiVersion,ordered[index])
  }
  const exhausted=await p.probe('vbr',async()=>reply(501,unsupported),true,()=>now)
  assert.equal(exhausted.api,'unsupported')
})
test('Microsoft 365 reports service version and ONE does not borrow a monitored VBR build',async()=>{const vbm=await p.probe('vb365',async()=>reply(200,{version:'8.5.0.1014'}),true,()=>now),one=await p.probe('one',async()=>reply(200,{items:[{version:'13.1.0.411'}]}),true,()=>now);assert.equal(vbm.productVersion,'8.5.0.1014');assert.equal(one.productVersion,null);assert.equal(one.apiVersion,'v2.3')})
test('401 with and without a token distinguish rejected access from required sign-in',async()=>{for(const token of [true,false]){const h=await p.probe('vbr',async()=>reply(401,{}),token,()=>now);assert.equal(h.authentication,token ? 'rejected':'required');assert.equal(h.connection,'reachable');assert.equal(h.apiVersion,null)}})
test('403 does not imply an offline server or a verified token',async()=>{const h=await p.probe('vb365',async()=>reply(403,{}),true,()=>now);assert.equal(h.authentication,'forbidden');assert.equal(h.connection,'reachable')})
test('404 and unsupported revisions are compatibility issues, not fabricated versions',async()=>{for(const code of [400,404,405,406,410]){const h=await p.probe('vb365',async()=>reply(code,{}),true,()=>now);assert.equal(h.api,'unsupported');assert.equal(h.apiVersion,null)}})
test('HTTP 500 and transport failures remain distinct',async()=>{const h=await p.probe('vb365',async()=>reply(500,{}),true,()=>now),down=await p.probe('vb365',async()=>{throw Error('private DNS detail')},true,()=>now);assert.equal(h.connection,'reachable');assert.equal(down.connection,'unreachable');assert.equal(down.httpStatus,null);assert.doesNotMatch(down.detail,/private DNS/)})
test('pre-HTTP failures describe OS permissions, DNS, TCP and TLS without leaking diagnostics',async()=>{
  for (const [code,detail] of [['EACCES',/denied outbound/],['ENOTFOUND',/resolve/],['ECONNREFUSED',/refused/],['EHOSTUNREACH',/route/],['UND_ERR_CONNECT_TIMEOUT',/timed out/],['SELF_SIGNED_CERT_IN_CHAIN',/certificate/],['secret-code',/No API response/]]) {
    const wrapped = {message:'secret-message',cause:{errors:[{code,reason:'secret-reason'}]}}
    const result=await p.probe('vb365',async()=>{throw wrapped},false)
    assert.equal(result.httpStatus,null)
    assert.equal(result.connection,'unreachable')
    assert.equal(result.authentication,'unknown')
    assert.match(result.detail,detail)
    assert.doesNotMatch(JSON.stringify(result),/secret-/)
  }
})
test('HTML, unrelated JSON and unauthenticated successes do not assert verified authentication',async()=>{const invalid=await p.probe('vbr',async()=>reply(200,{ok:true}),true,()=>now),html=await p.probe('vb365',async()=>({status:200,json:async()=>{throw Error('HTML')}}),true,()=>now),publicRead=await p.probe('vb365',async()=>reply(200,{version:'8'}),false,()=>now);assert.equal(invalid.api,'unknown');assert.equal(html.connection,'reachable');assert.equal(publicRead.authentication,'unknown')})
test('unsupported Kasten probes make no network requests',async()=>{const h=await p.probe('kasten',async()=>{throw Error('must not call')},false,()=>now);assert.equal(h.connection,'unchecked');assert.equal(h.apiVersion,null)})

test('footer distinguishes verified, mixed, failed, unverified and empty inventories; expired evidence cannot keep OK',async()=>{
  let clock=now
  const cache=new ConnectionChecks(()=>clock)
  function entry(key,patch={}) {return {key,check:async()=>({...row().health,checkedAt:new Date(clock).toISOString(),...patch})}}
  const good=entry('good'), down=entry('down',{connection:'unreachable'}), unknown=entry('unknown',{authentication:'unknown'})
  assert.equal((await cache.summary([])).status,'empty')
  assert.equal((await cache.summary([good])).status,'ok')
  assert.equal((await cache.summary([unknown])).status,'unverified')
  assert.equal((await cache.summary([good,unknown,down])).status,'warning')
  assert.equal((await cache.summary([down])).status,'error')
  clock+=300001
  assert.equal((await cache.summary([{key:'good',check:async()=>{throw Error('no check')}}])).status,'unverified')
})

test('concurrent and repeated footer reads share checks; the next bounded batch covers remaining sources',async()=>{
  let calls=0, active=0, peak=0
  const cache=new ConnectionChecks(()=>now),checks=Array.from({length:8},(_,index)=>({key:String(index),check:async()=>{
    calls++;active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,5));active--;return row().health
  }}))
  const [first,other]=await Promise.all([cache.summary(checks),cache.summary(checks)])
  assert.equal(first.pending,4);assert.equal(other.verified,4);assert.equal(calls,4);assert.equal(peak,4)
  assert.equal((await cache.summary(checks)).status,'ok');assert.equal(calls,8)
  await cache.summary(checks);assert.equal(calls,8)
})

function harness(options={}) {
  const records=new Map((options.sources || [{id:'source-a',platform:'vbr',host:'backup.test',port:9419,protocol:'https',name:'Primary',username:'admin',password:'stored-secret'},{id:'source-b',platform:'vbr',host:'other.test',port:9419,protocol:'https',username:'other',password:'other-secret'}]).map(source=>[source.id,{...source}]))
  const cookies=new Map(Object.entries(options.cookies || {veeam_source_id:'source-a',veeam_vbr_token_url:'https://backup.test:9419'})),saved=[],deleted=[],forgot=[],remembered=[],calls=[]
  const jar={get:key=>cookies.has(key) ? {value:cookies.get(key)}:undefined,set:(key,value)=>cookies.set(key,value),delete:key=>cookies.delete(key)}
  const configStore={getAll:()=>[...records.values()].filter(source=>!source.id.startsWith('env-')).map(({password,...source})=>({...source,hasCredentials:!!password})),getById:id=>records.get(id) || null,save:source=>{saved.push({...source});records.set(source.id,{...source})},delete:id=>{deleted.push(id);records.delete(id)}}
  const tokenManager={getToken:async id=>options.token===null ? null:`token:${id}`,peek:()=>options.cache || null,remember:(...args)=>remembered.push(args),forget:id=>forgot.push(id)}
  class Response {constructor(body,init={}){this.body=body;this.status=init.status || 200;this.headers=init.headers}static json(body,init){return new Response(body,init)}}
  const dependencies={'node:crypto':{randomUUID:()=> '11111111-1111-4111-8111-111111111111'},'next/server':{NextResponse:Response},'next/headers':{cookies:async()=>jar},'./config-store':{configStore},'./token-manager':{tokenManager},'../utils/cookie-manager':{getChunkedCookie:(jar,key)=>jar.get(key)?.value,setChunkedCookie:async(jar,key,value)=>jar.set(key,value),deleteChunkedCookie:async(jar,key)=>jar.delete(key)},'../data-sources/model':m,'../data-sources/probe':p}
  dependencies['../vbr/version-response']=require('../lib/vbr/version-response.ts')
  dependencies['./application-grant']=require('../lib/server/application-grant.ts')
  dependencies['./request-origin']=require('../lib/server/request-origin.ts')
  dependencies['./read-cache-scope']=require('../lib/server/read-cache-scope.ts')
  dependencies['../data-sources/connection-summary']=require('../lib/data-sources/connection-summary.ts')
  const exports={},context={exports,require:key=>{if(!dependencies[key])throw Error(key);return dependencies[key]},URL,URLSearchParams,AbortSignal,Date,console:options.console||console,
    fetch:async(url,init)=>{calls.push({url:String(url),...init});return options.fetch ? options.fetch(url,init):reply(200,{access_token:'returned-secret-token',expires_in:900})}}
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../lib/server/data-sources.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,context)
  const request=(body={},query='')=>({headers:new Headers({origin:options.origin || 'http://localhost:3000'}),nextUrl:new URL(`http://localhost:3000/api/administration/data-sources${query}`),signal:new AbortController().signal,json:async()=>body})
  return {exports,request,records,cookies,saved,deleted,forgot,remembered,calls,jar}
}
test('Azure reporting stays on the selected appliance and retries one expired token',async()=>{
  const azure = { id: 'appliance', platform: 'vbazure', protocol: 'https', host: 'appliance.test', port: 443, username: 'operator', password: 'fixture-secret', hasCredentials: true }
  const records = new Map([[azure.id, azure], ['vbr', { ...azure, id: 'vbr', platform: 'vbr' }]])
  const calls = [], exports = {}
  let browserSelections = 0, token = 'expired', refreshes = 0, fresh = false
  const dependencies = {
    'next/headers': { cookies: async () => { browserSelections++; return { get: key => !fresh && key === m.sessionKeys.vbazure.id ? { value: azure.id } : undefined } } },
    '../data-sources/model': m,
    './config-store': { configStore: { getById: id => records.get(id), getAll: () => [...records.values()] }, vbrOrigin: source => new URL(source.protocol + '://' + source.host + ':' + source.port).origin },
    './read-cache-scope': require('../lib/server/read-cache-scope.ts'),
    './token-manager': { tokenManager: {
      getToken: async id => { assert.equal(id, azure.id); return token }, peek: () => ({ accessToken: token }),
      refreshToken: async () => { refreshes++; token = 'renewed'; return token },
    } },
  }
  const context = { exports, URL, AbortSignal, require: key => dependencies[key],
    fetch: async (url, init) => {
      calls.push({ url: String(url), ...init })
      return reply(init.headers.Authorization === 'Bearer expired' ? 401 : 200, {})
    },
  }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve('../lib/server/vbazure.ts'), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, context)
  const pinned = await exports.azureClient(azure.id)
  records.set(azure.id, { ...azure, password: 'rotated' })
  const rotated = await exports.azureClient(azure.id)
  assert.notEqual(rotated.scope,pinned.scope)
  assert.equal(rotated.historyScope,pinned.historyScope)
  records.set(azure.id, { ...azure, username: 'other' })
  assert.notEqual((await exports.azureClient(azure.id)).historyScope,pinned.historyScope)
  records.set(azure.id,azure)
  assert.equal(browserSelections, 0)
  const client = await exports.azureClient()
  assert.equal(client.scope, pinned.scope)
  assert.equal(browserSelections, 1)
  fresh = true
  assert.equal((await exports.azureClient()).id, azure.id)
  await assert.rejects(exports.azureClient('vbr'), { status: 401 })
  assert.equal((await client.request('/api/v10/jobSessions?Limit=50')).status, 200)
  assert.equal(refreshes, 1); assert.equal(calls.length, 2)
  assert.ok(calls.every(call => call.url === 'https://appliance.test/api/v10/jobSessions?Limit=50' && call.redirect === 'error'))
  await client.request('/policy/slaBased/virtualMachines/estimateCost?Limit=500', { method: 'POST', body: { policy: 'example' } })
  assert.equal(calls[2].headers.Authorization, 'Bearer renewed'); assert.equal(calls[2].body, '{"policy":"example"}')
  for (const path of ['https://other.test/overview', '/policies/sql/startEnabled', '/policy/slaBased/virtualMachines/example/start', '/api/v10/../oauth2/token']) {
    await assert.rejects(client.request(path), { status: 400 })
  }
  await assert.rejects(client.request('/policies/virtualMachines', { method: 'POST' }), { status: 400 })
  records.set(azure.id, { ...azure, host: 'replacement.test' })
  await assert.rejects(pinned.request('/license'), { status: 409 })
  assert.equal(calls.length, 3)
})
test('Azure appliance accepts the web console URL, uses its v10 product probe and keeps OAuth server-side',async()=>{
  assert.equal(m.azureEndpoint('https://AZURE.test/#/home/overview','443'),'https://azure.test')
  assert.equal(m.azureEndpoint('azure.test:8443','443'),'https://azure.test:8443')
  assert.throws(()=>m.azureEndpoint('http://azure.test','443'))
  assert.throws(()=>m.azureEndpoint('https://operator:secret@azure.test','443'))
  const h=harness({sources:[],cookies:{},fetch:async url=>url.pathname==='/api/oauth2/token'
    ? reply(200,{access_token:'fixture-token',expires_in:600}) : reply(200,{serverVersion:'10.1'})})
  const input={url:'https://azure.test',name:'Azure appliance',username:'operator',password:'fixture-secret'}
  const result=await h.exports.connectAzure(h.request(input))
  assert.equal(result.status,200)
  assert.equal(h.calls[0].url,'https://azure.test/api/oauth2/token')
  assert.equal(h.calls[0].body.get('grant_type'),'password')
  assert.equal(h.calls[0].headers['x-api-version'],undefined)
  assert.equal(h.saved[0].platform,'vbazure')
  assert.equal(h.cookies.get('veeam_vbazure_source_id'),result.body.sourceId)
  assert.equal(h.cookies.has('veeam_source_id'),false)
  assert.doesNotMatch(JSON.stringify([...h.cookies,result.body]),/fixture-secret|fixture-token/)
  const check=await h.exports.readSources(h.request({},'?check=1'))
  assert.equal(check.body.sources[0].health.authentication,'verified')
  assert.equal(check.body.sources[0].health.productVersion,'10.1')
  assert.equal(h.calls[1].url,'https://azure.test/api/v10/system/about')
  assert.equal((await h.exports.connectAzure(h.request(input))).status,409)
  assert.equal(h.calls.length,2)
  h.cookies.clear()
  assert.equal(h.exports.catalog(h.jar)[0].selected,true)
  await h.exports.mutateSource(h.request({}), 'disconnect', result.body.sourceId)
  assert.equal(h.exports.catalog(h.jar)[0].selected,false)
  assert.equal(m.azureSelection(h.jar,h.saved),null)
  await h.exports.mutateSource(h.request({}), 'connect', result.body.sourceId)
  assert.equal(h.exports.catalog(h.jar)[0].selected,true)
  const bad=harness({sources:[],cookies:{},fetch:async()=>reply(401,{})})
  assert.equal((await bad.exports.connectAzure(bad.request(input))).status,401)
  assert.equal(bad.saved.length,0)
})
test('catalog binds selection to the exact source rather than every source of a platform',()=>{const h=harness(),rows=h.exports.catalog(h.jar);assert.equal(rows[0].selected,true);assert.equal(rows[1].selected,false);assert.equal(rows[0].name,'Primary');assert.doesNotMatch(JSON.stringify(rows),/stored-secret|other-secret/)})
test('environment credentials are independent and duplicate endpoints appear only once',()=>{const h=harness({sources:[{id:'source-a',platform:'vbr',host:'host.test',port:9419,protocol:'https',username:'a',password:'secret'},{id:'env-vbr',platform:'vbr',host:'host.test',port:9419,protocol:'https',username:'a',password:'secret'},{id:'env-vb365',platform:'vb365',host:'m365.test',port:4443,protocol:'https',username:'b'}]});const rows=h.exports.catalog(h.jar);assert.equal(rows.length,2);assert.equal(rows.find(row=>row.type==='vb365').hasCredentials,false)})
test('legacy cookie selection requires the same endpoint and alias normalization',()=>{const h=harness({sources:[{id:'one-a',platform:'veeam-one',host:'one.test',port:1239,protocol:'https',username:'a'}],cookies:{veeam_one_token:'secret',veeam_one_token_url:'https://one.test:1239'}});assert.equal(h.exports.catalog(h.jar)[0].selected,true);assert.equal(h.exports.catalog(h.jar)[0].type,'one')})
test('source creation persists name without credentials and rejects duplicate endpoint',async()=>{const h=harness(),result=await h.exports.mutateSource(h.request({type:'vb365',name:'Cloud',url:'https://cloud.test:4443'}),'add');assert.equal(result.status,201);assert.equal(h.saved[0].name,'Cloud');assert.equal(h.saved[0].password,undefined);const duplicate=await h.exports.mutateSource(h.request({type:'vbr',name:'Dup',url:'https://backup.test:9419/'}),'add');assert.equal(duplicate.status,409)})
test('changing a saved VBR grant preserves every other source and its selected browser session',async()=>{
  const platforms=['vbr','vb365','one','vro']
  const sources=platforms.map(platform=>({id:'id-'+platform,platform,host:platform+'.test',port:443,protocol:'https',username:platform,password:'fixture'}))
  const cookies={}
  for(const platform of platforms){
    const keys=m.sessionKeys[platform]
    cookies[keys.id]='id-'+platform
    cookies[keys.token]='existing-'+platform
    cookies[keys.token+'_url']='https://'+platform+'.test'
  }
  const h=harness({sources,cookies,fetch:async()=>reply(200,{access_token:'vbr-grant',expires_in:900})})
  const app={method:'application',clientId:'urn:test-client',clientSecret:'test-only'}
  for(const credentials of [app,{username:'vbr',password:'fixture'}]){
    assert.equal((await h.exports.mutateSource(h.request(credentials),'connect','id-vbr')).status,200)
    for(const source of sources.slice(1)){
      assert.deepEqual(h.records.get(source.id),source)
      const keys=m.sessionKeys[source.platform]
      for(const key of [keys.id,keys.token,keys.token+'_url'])assert.equal(h.cookies.get(key),cookies[key])
    }
  }
  const previousCalls=h.calls.length
  for(const source of sources.slice(1)){
    assert.equal((await h.exports.mutateSource(h.request(app),'connect',source.id)).status,400)
  }
  assert.equal(h.calls.length,previousCalls)
})
test('a saved VBR connector can change grants in both directions and validates before replacing credentials',async()=>{
  let accepted=true
  const h=harness({fetch:async()=>accepted?reply(200,{access_token:'ticket',expires_in:900}):reply(401,{})})
  const change=body=>h.exports.mutateSource(h.request(body),'connect','source-a')
  const app={method:'application',clientId:'urn:veeam:fixture',clientSecret:'test-only & value'}
  assert.equal((await change(app)).status,200)
  assert.equal(h.records.get('source-a').authMethod,'application')
  assert.equal(h.exports.catalog(h.jar)[0].authMethod,'application')
  assert(!JSON.stringify(h.exports.catalog(h.jar)).includes(app.clientSecret))
  assert.equal((await change({})).status,200)
  for(const call of h.calls.slice(-2)){
    assert.equal(call.body.toString(),'grant_type=client_credentials')
    assert.equal(call.headers.Authorization,'Basic '+Buffer.from('urn%3Aveeam%3Afixture:test-only+%26+value').toString('base64'))
  }
  accepted=false
  assert.equal((await change({username:'fixture',password:'other'})).status,401)
  assert.equal(h.records.get('source-a').authMethod,'application')
  accepted=true
  assert.equal((await change({username:'fixture',password:'other'})).status,200)
  assert.equal(h.records.get('source-a').authMethod,'password')
  assert.equal(h.calls.at(-1).body.get('grant_type'),'password')
})
test('foreign origins and unknown source IDs cannot change configuration or trigger authentication',async()=>{const h=harness({origin:'https://foreign.test'});assert.equal((await h.exports.mutateSource(h.request({}),'connect','source-a')).status,403);assert.equal(h.calls.length,0);const good=harness();assert.equal((await good.exports.mutateSource(good.request({}),'remove','missing')).status,404);assert.equal(good.deleted.length,0)})
test('display-name edits preserve the endpoint, credentials and browser selection',async()=>{const h=harness(),result=await h.exports.mutateSource(h.request({name:'Renamed',url:'https://backup.test:9419/'}),'edit','source-a');assert.equal(result.status,200);assert.equal(h.records.get('source-a').name,'Renamed');assert.equal(h.records.get('source-a').password,'stored-secret');assert.equal(h.cookies.get('veeam_source_id'),'source-a');assert.equal(h.forgot.length,0)})
test('endpoint edits clear credentials and cached tokens instead of sending old secrets to the new host',async()=>{const h=harness(),result=await h.exports.mutateSource(h.request({name:'Moved',url:'https://new.test:9419'}),'edit','source-a');assert.equal(result.body.requiresAuthentication,true);assert.equal(h.records.get('source-a').password,undefined);assert.equal(h.records.get('source-a').username,'');assert.equal(h.cookies.has('veeam_source_id'),false);assert.deepEqual(h.forgot,['source-a']);assert.equal(h.calls.length,0)})
test('disconnect removes only the selected browser session and never deletes configuration',async()=>{const h=harness();await h.exports.mutateSource(h.request(),'disconnect','source-b');assert.equal(h.cookies.get('veeam_source_id'),'source-a');await h.exports.mutateSource(h.request(),'disconnect','source-a');assert.equal(h.cookies.has('veeam_source_id'),false);assert.equal(h.records.size,2);assert.equal(h.deleted.length,0)})
test('remove targets exactly one source and leaves a different selected session intact',async()=>{const h=harness();await h.exports.mutateSource(h.request(),'remove','source-b');assert.deepEqual(h.deleted,['source-b']);assert.equal(h.cookies.get('veeam_source_id'),'source-a');assert.equal(h.records.has('source-a'),true)})
test('environment sources cannot be edited, removed or have credentials replaced from the UI',async()=>{const h=harness({sources:[{id:'env-vbr',platform:'vbr',host:'env.test',protocol:'https',port:9419,username:'admin',password:'env-secret'}]});for(const [action,body] of [['remove',{}],['edit',{name:'New',url:'https://new.test'}],['connect',{username:'new',password:'new'}]])assert.equal((await h.exports.mutateSource(h.request(body),action,'env-vbr')).status,409);assert.equal(h.saved.length,0);assert.equal(h.calls.length,0)})
test('failed authentication preserves existing credentials and selection and excludes error bodies',async()=>{const h=harness({fetch:async()=>reply(401,{message:'secret stack credentials'})}),result=await h.exports.mutateSource(h.request({username:'new',password:'bad-secret'}),'connect','source-a');assert.equal(result.status,401);assert.equal(h.saved.length,0);assert.equal(h.records.get('source-a').password,'stored-secret');assert.equal(h.cookies.get('veeam_source_id'),'source-a');assert.doesNotMatch(JSON.stringify(result),/bad-secret|stored-secret|secret stack/)})
test('a blocked sign-in uses a safe transport diagnostic and never claims an upstream HTTP status',async()=>{
  const events=[]
  const h=harness({console:{warn:(_message,fields)=>events.push(fields)},fetch:async()=>{throw {cause:{code:'EACCES',message:'private-diagnostic'}}}})
  const r=await h.exports.mutateSource(h.request({}),'connect','source-a')
  assert.equal(r.status,502)
  assert.match(r.body.error,/denied outbound/)
  assert.deepEqual(JSON.parse(JSON.stringify(events)),[{platform:'vbr',stage:'authentication',code:'EACCES'}])
  assert.doesNotMatch(JSON.stringify([r,events]),/stored-secret|private-diagnostic|HTTP/)
})
test('a failed sign-in endpoint reports the upstream response status without logging its content',async()=>{
  const events=[]
  const h=harness({console:{warn:(_message,fields)=>events.push(fields)},fetch:async()=>reply(503,{message:'private-body'})})
  const r=await h.exports.mutateSource(h.request({}),'connect','source-a')
  assert.equal(r.status,502)
  assert.match(r.body.error,/endpoint returned HTTP 503/)
  assert.equal(events[0].httpStatus,503)
  assert.doesNotMatch(JSON.stringify([r,events]),/private-body/)
})
test('successful connection keeps stable source identity and only saves credentials after authentication',async()=>{const h=harness(),result=await h.exports.mutateSource(h.request({username:'updated',password:'new-secret'}),'connect','source-a');assert.equal(result.status,200);assert.equal(h.records.get('source-a').username,'updated');assert.equal(h.cookies.get('veeam_source_id'),'source-a');assert.equal(h.remembered[0][0],'source-a');assert.equal(h.calls[0].url,'https://backup.test:9419/api/oauth2/token');assert.equal(h.calls[0].headers['x-api-version'],'1.3-rev0');assert.equal(h.calls[0].redirect,'error');assert.doesNotMatch(JSON.stringify(result),/returned-secret-token|new-secret/)})
test('saved-credential connection resolves credentials from the target source only',async()=>{const h=harness();await h.exports.mutateSource(h.request({}),'connect','source-b');assert.equal(h.calls[0].url,'https://other.test:9419/api/oauth2/token');assert.equal(h.calls[0].body.get('password'),'other-secret');assert.equal(h.saved.length,0);assert.equal(h.cookies.get('veeam_source_id'),'source-b')})
test('source reads use each source origin/token and expose only allowlisted health metadata',async()=>{const h=harness({fetch:async()=>reply(200,{...serverInfo,name:'host',password:'response-secret'}),cache:{expiresAt:2000000000,authenticatedAt:1900000000,expiryReported:true,accessToken:'cached-secret'}}),result=await h.exports.readSources(h.request({},'?check=1'));assert.equal(result.status,200);assert.equal(h.calls.length,2);assert.ok(h.calls.every(call=>call.headers.Authorization===`Bearer token:${call.url.includes('other.test') ? 'source-b':'source-a'}`));assert.doesNotMatch(JSON.stringify(result),/response-secret|cached-secret|stored-secret/);assert.equal(result.headers['Cache-Control'],'private, no-store')})
test('single-source check cannot broaden to another source or URL',async()=>{const h=harness({fetch:async()=>reply(200,serverInfo)}),result=await h.exports.readSources(h.request({},'?check=1&id=source-b'));assert.equal(result.body.sources.length,1);assert.equal(h.calls.length,1);assert.ok(h.calls[0].url.startsWith('https://other.test'));assert.equal((await h.exports.readSources(h.request({},'?check=1&id=missing'))).status,404)})
test('footer returns aggregate status only and reuses explicit verified reads without reauthenticating',async()=>{
  const h=harness({fetch:async()=>reply(200,{...serverInfo,name:'private host'})})
  await h.exports.readSources(h.request({},'?check=1'))
  assert.equal(h.calls.length,2)
  const overview=await h.exports.readConnectionSummary(h.request())
  assert.equal(overview.status,200);assert.equal(overview.body.status,'ok');assert.equal(overview.body.verified,2)
  assert.equal(overview.headers['Cache-Control'],'private, no-store')
  assert.equal(h.calls.length,2)
  assert.doesNotMatch(JSON.stringify(overview.body),/private host|backup\.test|admin|stored-secret|token|source-a|source-b/)
})
test('background checks only read configured endpoints and cannot assert access from saved credentials or a foreign token',async()=>{
  const h=harness({cookies:{veeam_source_id:'source-a',veeam_vbr_token:'wrong-endpoint-token',veeam_vbr_token_url:'https://untrusted.test'},fetch:async()=>reply(401,{})})
  const overview=await h.exports.readConnectionSummary(h.request())
  assert.equal(overview.body.status,'unverified');assert.equal(h.calls.length,2)
  assert.ok(h.calls.every(call=>(call.method || 'GET')==='GET' && !call.headers.Authorization && !call.url.includes('untrusted')))
  const legacy=harness({sources:[],cookies:{veeam_vbr_token:'legacy',veeam_vbr_token_url:'https://untrusted.test'}})
  const missing=await legacy.exports.readConnectionSummary(legacy.request());assert.equal(missing.body.status,'unverified');assert.equal(missing.body.total,1)
  assert.equal(legacy.calls.length,0)
})
test('source checks are bounded to four concurrent network reads and retain failures',async()=>{let active=0,peak=0;const h=harness({sources:Array.from({length:9},(_,i)=>({id:`s-${i}`,platform:'vbr',host:`h${i}.test`,port:9419,protocol:'https',username:'a',password:'secret'})),fetch:async url=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,5));active--;if(String(url).includes('h2.test'))throw Error('offline');return reply(200,serverInfo)}}),result=await h.exports.readSources(h.request({},'?check=1'));assert.equal(result.body.sources.length,9);assert.equal(peak,4);assert.equal(result.body.sources[2].health.connection,'unreachable')})
test('ONE read can renew saved authentication without changing browser selection or saved data',async()=>{const h=harness({sources:[{id:'one-a',platform:'one',host:'one.test',port:1239,protocol:'https',username:'a',password:'secret'}],cookies:{},fetch:async(_,init)=>init.method==='POST' ? reply(200,{access_token:'one-token',expires_in:900}):reply(200,{items:[]})}),result=await h.exports.readSources(h.request({},'?check=1'));assert.equal(result.body.sources[0].health.authentication,'verified');assert.equal(h.cookies.size,0);assert.equal(h.saved.length,0);assert.equal(h.calls[1].headers.Authorization,'Bearer one-token')})
test('a concurrent endpoint edit cannot commit an authentication token to the changed source',async()=>{let h;h=harness({fetch:async()=>{h.records.set('source-a',{...h.records.get('source-a'),host:'moved.test',password:undefined});return reply(200,{access_token:'old-origin-token',expires_in:900})}});const result=await h.exports.mutateSource(h.request({}),'connect','source-a');assert.equal(result.status,409);assert.equal(h.remembered.length,0);assert.equal(h.saved.length,0)})
test('a concurrent deletion cannot recreate a source after authentication',async()=>{let h;h=harness({fetch:async()=>{h.records.delete('source-a');return reply(200,{access_token:'old-origin-token',expires_in:900})}});const result=await h.exports.mutateSource(h.request({username:'new',password:'new'}),'connect','source-a');assert.equal(result.status,404);assert.equal(h.remembered.length,0);assert.equal(h.records.has('source-a'),false)})
test('a concurrent rename is retained when credentials are updated successfully',async()=>{let h;h=harness({fetch:async()=>{h.records.set('source-a',{...h.records.get('source-a'),name:'New name'});return reply(200,{access_token:'token',expires_in:900})}});await h.exports.mutateSource(h.request({username:'new',password:'new'}),'connect','source-a');assert.equal(h.records.get('source-a').name,'New name')})
test('a concurrent source move during a ONE check cannot cache or transmit a token to the old endpoint',async()=>{let h;h=harness({sources:[{id:'one-a',platform:'one',host:'one.test',port:1239,protocol:'https',username:'a',password:'secret'}],cookies:{},fetch:async()=>{h.records.set('one-a',{...h.records.get('one-a'),host:'moved.test'});return reply(200,{access_token:'token',expires_in:900})}});const result=await h.exports.readSources(h.request({},'?check=1'));assert.equal(h.calls.length,1);assert.equal(h.remembered.length,0);assert.equal(result.body.sources[0].health.authentication,'unknown')})
