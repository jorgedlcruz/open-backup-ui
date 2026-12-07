// Open Backup UI v1.4.0
const fs=require('node:fs'),ts=require('typescript'),assert=require('node:assert/strict'),{test}=require('node:test')
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
const {viewerRoute}=require('../lib/vbr-viewer/access.cjs')
const {createViewerSessions}=require('../lib/vbr-viewer/connection.ts')
const admin=new URL('http://127.0.0.1:3136'),viewer=new URL('http://vbr-viewer.localhost:3136')
test('application viewer origin only exposes its own assets, session and read-only collection',()=>{
  assert.equal(viewerRoute(admin,'/vbr-viewer','GET').redirect,new URL('/vbr-viewer',viewer).href)
  assert.equal(viewerRoute(admin,'/api/vbr-viewer/session','POST').deny,true)
  assert.equal(viewerRoute(admin,'/api/administration/data-sources','GET'),null)
  assert.equal(viewerRoute(viewer,'/api/vbr-viewer/session','POST').allow,true)
  assert.equal(viewerRoute(viewer,'/api/vbr-viewer/records','GET').allow,true)
  assert.equal(viewerRoute(viewer,'/api/vbr-viewer/records','POST').deny,true)
  for(const p of ['/settings','/api/administration/data-sources','/api/vbr/restore/agent-volumes','/api/vbr/application-registrations','/api/auth/vbr','/api/mcp','/_local/m365-unlock']){
    for(const method of ['GET','POST','PATCH','DELETE'])assert.equal(viewerRoute(viewer,p,method).deny,true)
  }
  assert.equal(viewerRoute(new URL('http://vbr-viewer.localhost.:3136'),'/settings','GET').deny,true)
  assert.equal(viewerRoute(new URL('https://viewer.example.test'),'/api/vbr-viewer/records','GET','https://viewer.example.test').allow,true)
  assert.equal(viewerRoute(new URL('http://viewer.example.test'),'/api/vbr-viewer/records','GET','https://viewer.example.test').deny,true)
})
test('scoped application sessions send only their own grant and reflect VBR endpoint permissions',async()=>{
  let now=1000,source={id:'vbr-one',url:'https://vbr.test:9419'},denyJobs=true
  const calls=[]
  const fetcher=async(url,init)=>{
    const headers=new Headers(init.headers);calls.push({url,headers,init})
    if(url.pathname==='/api/oauth2/token'){
      assert.equal(init.method,'POST')
      assert.equal(init.body.toString(),'grant_type=client_credentials')
      return Response.json({access_token:'fixture-app-token',expires_in:900})
    }
    assert.equal(init.method||'GET','GET')
    assert.equal(headers.get('authorization'),'Bearer fixture-app-token')
    if(url.pathname.endsWith('jobs/states')&&denyJobs)return new Response(null,{status:403})
    return Response.json({data:[{id:'fixture-row',name:'Inventory job',type:'Backup',secretField:'omit'}],pagination:{total:28}})
  }
  const sessions=createViewerSessions(()=>source,fetcher,()=>now)
  const {key,identity}=await sessions.connect('urn:viewer:blue','fixture secret:one','')
  assert.equal(identity.expiresAt,901000)
  assert.equal(identity.source,'vbr.test:9419')
  assert.equal(JSON.stringify(identity).includes('token'),false)
  assert.match(key,/^[\w-]{43}$/)
  assert.deepEqual(sessions.who(key),identity)
  assert.equal(calls[0].headers.get('authorization'),'Basic '+Buffer.from('urn%3Aviewer%3Ablue:fixture+secret%3Aone').toString('base64'))
  await assert.rejects(sessions.records(key,'jobs',0),{status:403})
  const rows=await sessions.records(key,'backups',25)
  assert.equal(rows.total,28)
  assert.equal(rows.rows.length,1)
  assert.equal('secretField' in rows.rows[0],false)
  assert.equal(calls.at(-1).url.searchParams.get('limit'),'25')
  assert.equal(calls.at(-1).url.searchParams.get('skip'),'25')
  denyJobs=false;assert.equal((await sessions.records(key,'jobs',0)).total,28)
  await assert.rejects(sessions.records(key,'/restore',0),{status:400})
  await assert.rejects(sessions.records('another-session','jobs',0),{status:401})
  source={id:'vbr-two',url:'https://other.test:9419'}
  await assert.rejects(sessions.records(key,'jobs',0),{status:401})
  const renewed=await sessions.connect('urn:viewer:blue','fixture secret:one','')
  now+=900001
  assert.throws(()=>sessions.who(renewed.key),{status:401})
})
