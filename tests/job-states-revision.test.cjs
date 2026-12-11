// Open Backup UI v1.5.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), ts = require('typescript'), Module = require('node:module')

require.extensions['.ts'] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'), {
  compilerOptions: { module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, esModuleInterop:true },
}).outputText,file)

test('configured job states use the selected source revision and preserve state filters', async () => {
  const calls=[]
  let revision
  const original=Module._load
  let GET
  try {
    Module._load=function(name,parent,...args) {
      if(parent?.filename.endsWith('route.ts')){
        if(name==='next/headers')return {cookies:async()=>({get:key=>key==='veeam_source_id'?{value:'source'}:undefined})}
        if(name==='next/server')return {NextResponse:Response}
        if(name==='@/lib/server/vbr-proxy-connection')return {}
        if(name==='@/lib/investigation/model')return {validId:id=>/^[0-9a-f-]{36}$/.test(id)}
        if(name==='@/lib/server/vbr-read')return {withVbrRead:async(_request,callback)=>Response.json(await callback(
          async(path,actual)=>{calls.push({path,actual});return {data:[]}},'VBR',null,{getRevision:async()=>revision}
        ))}
      }
      return original.call(this,name,parent,...args)
    }
    ;({GET}=require('../app/api/veeam/jobs/[id]/route.ts'))
  }finally{Module._load=original}
  for(revision of ['1.3-rev0','1.3-rev1','1.3-rev2','1.3-rev3']){
    const nextUrl=new URL('https://ui.example/api/veeam/jobs/states?skip=100&limit=100&typeFilter=StorageCopy')
    const result=await GET({nextUrl},{params:Promise.resolve({id:'states'})})
    assert.equal(result.status,200)
    assert.deepEqual(calls.at(-1),{path:'/api/v1/jobs/states'+nextUrl.search,actual:revision})
  }
})

test('session history uses the negotiated schema and can see a platform run after token refresh', async () => {
  const original = Module._load, calls = []
  const session = { id:'aaaaaaaa-bbbb-4ccc-9ddd-eeeeeeeeeeee', sessionType:'PlatformBackupJob' }
  let GET
  try {
    Module._load = function(name, parent, ...args) {
      if (parent?.filename.endsWith('route.ts')) {
        if (name === 'next/server') return { NextResponse:Response }
        if (name === '@/lib/server/vbr-proxy-connection') return { vbrProxyConnection:async () =>
          ({baseUrl:'https://vbr.test',token:'expired',refresh:async () => 'fresh'}) }
        if (name.endsWith('/lib/vbr/compatible-fetch')) return {
          resolveForEndpoint:async (_url, auth) => {
            if (auth === 'Bearer expired') throw new Error('Session expired')
            return '1.3-rev3'
          },
          fetchVbrCompatible:async (url, init) => {
            const revision = init.headers['x-api-version']
            calls.push([new URL(url).search, revision])
            if (init.headers.Authorization === 'Bearer expired') return new Response(null,{status:401})
            return Response.json({ data:revision === '1.3-rev3' ? [session] : [] })
          },
        }
      }
      return original.call(this,name,parent,...args)
    }
    ;({GET} = require('../app/api/veeam/sessions/route.ts'))
  } finally { Module._load = original }
  const query = '?limit=5&jobIdFilter=example'
  const response = await GET(new Request('https://ui.example/api/veeam/sessions'+query))
  assert.deepEqual(await response.json(),{data:[session]})
  assert.deepEqual(calls,[[query,'1.3-rev1'],[query,'1.3-rev3']])
})

test('job starts negotiate on a read and submit once, including for platform jobs', async t => {
  const jobId='4fd3c4ba-8913-40a9-816f-9622da6462fb', sessionId='f872441d-5ded-4bde-9702-f24e9c9d20e3'
  const route=require.resolve('../app/api/veeam/jobs/[id]/route.ts'), previous=require.cache[route]
  delete require.cache[route]
  const original=Module._load, calls=[]
  let account='saved-password', info, respond, POST
  let refreshes=0
  try {
    Module._load=function(name,parent,...args) {
      if (parent?.filename===route) {
        if (name==='next/server') return {NextResponse:Response}
        if (name==='next/headers'||name==='@/lib/server/vbr-read') return {}
        if (name==='@/lib/investigation/model') return require('../lib/investigation/model.ts')
        if (name==='@/lib/server/vbr-proxy-connection') return {vbrProxyConnection:async()=>({
          baseUrl:'https://source.example',token:account,refresh:async()=>{refreshes++;return 'another-token'},
        })}
      }
      return original.call(this,name,parent,...args)
    }
    ;({POST}=require(route))
  } finally { Module._load=original; delete require.cache[route]; if(previous)require.cache[route]=previous }
  t.mock.method(global,'fetch',async(url,init)=>{
    const method=init.method??'GET', headers=new Headers(init.headers)
    calls.push({path:url.pathname,method,revision:headers.get('x-api-version'),auth:headers.get('authorization'),payload:init.body})
    assert.equal(url.origin,'https://source.example')
    if (method==='GET') {assert.equal(url.pathname,'/api/v1/serverInfo');return info()}
    assert.equal(url.pathname,`/api/v1/jobs/${jobId}/start`)
    assert.equal(init.redirect,'error')
    return respond()
  })
  const send=(id=jobId,origin='https://ui.example')=>{
    const nextUrl=new URL(`https://ui.example/api/veeam/jobs/${id}`)
    const req=new Request(nextUrl,{method:'POST',headers:{origin},body:JSON.stringify({action:'start',requestPayload:{performActiveFull:false}})})
    return POST(Object.assign(req,{nextUrl}),{params:Promise.resolve({id})})
  }
  info=()=>Response.json({vbrId:'fixture',name:'VBR',buildVersion:'13.2.0.1'})
  const session=()=>Response.json({id:sessionId,jobId,sessionType:'PlatformBackupJob'},{status:201})
  respond=session
  for(account of ['saved-password','app-registration']) {
    calls.length=0
    assert.deepEqual(await (await send()).json(),{success:true,sessionId})
    assert.deepEqual(calls.map(c=>[c.method,c.revision,c.auth]),[['GET','1.3-rev3','Bearer '+account],['POST','1.3-rev3','Bearer '+account]])
    assert.deepEqual(JSON.parse(calls[1].payload),{performActiveFull:false})
  }
  // The documented success cases without a directly linkable parent session.
  for(const reply of [()=>new Response(null,{status:204}),()=>Response.json({id:'00000000-0000-0000-0000-000000000000',jobId,sessionType:'AgentPolicy'},{status:201})]) {
    respond=reply
    assert.deepEqual(await (await send()).json(),{success:true})
  }
  for(const [reply,uncertain] of [
    [()=>new Response(null,{status:500}),true], [()=>{throw Error('connection closed')},true],
    [()=>new Response('truncated',{status:201}),true], [()=>Response.json({id:sessionId,jobId:sessionId}),true],
    [()=>new Response(null,{status:403}),false], [()=>new Response(null,{status:401}),false],
  ]) {
    respond=reply; calls.length=0
    const result=await send()
    assert.equal((await result.json()).uncertain,uncertain)
    assert.equal(calls.filter(c=>c.method==='POST').length,1)
    assert.equal(refreshes,0)
  }
  calls.length=0
  assert.equal((await send('states')).status,400)
  assert.equal((await send(jobId,'https://elsewhere.example')).status,403)
  assert.equal(calls.length,0)
  account='denied'; info=()=>new Response(null,{status:403})
  assert.equal((await (await send()).json()).uncertain,false)
  assert.deepEqual(calls.map(c=>c.method),['GET'])
  account='app-registration'; calls.length=0
  let arrived,finish
  const dispatched=new Promise(resolve=>{arrived=resolve})
  respond=()=>{arrived();return new Promise(resolve=>{finish=()=>resolve(session())})}
  const first=send(); await dispatched
  try {assert.equal((await send()).status,409);assert.equal(calls.length,1)} finally {finish()}
  assert.deepEqual(await (await first).json(),{success:true,sessionId})
})

test('job creation returns the VBR status and structured or plain-text error without logging job details', async t => {
  let upstream
  const original = Module._load
  let POST
  try {
    Module._load = function(name, parent, ...args) {
      if (parent?.filename.endsWith('route.ts')) {
        if (name === 'next/server') return { NextResponse: Response }
        if (name === '@/lib/server/vbr-proxy-connection') return {
          vbrProxyConnection: async () => ({ baseUrl: 'https://vbr.test', token: 'fixture', refresh: null }),
        }
        if (name.endsWith('/lib/vbr/compatible-fetch')) return { fetchVbrCompatible: async () => upstream }
      }
      return original.call(this, name, parent, ...args)
    }
    ;({ POST } = require('../app/api/veeam/jobs/route.ts'))
  } finally { Module._load = original }

  const errors = t.mock.method(console, 'error', () => {})
  for (const [status, body, expected] of [
    [409, '{"message":"A job with this name already exists."}', { message: 'A job with this name already exists.' }],
    [503, 'VBR is busy', { message: 'VBR is busy' }],
    [403, '', { message: '' }],
  ]) {
    upstream = new Response(body, { status })
    const request = new Request('https://console.test/api/veeam/jobs', {
      method: 'POST', body: JSON.stringify({ name: 'Example backup' }),
    })
    const result = await POST(request)
    assert.equal(result.status, status)
    assert.deepEqual(await result.json(), { error: 'Failed to create backup job', details: expected })
  }
  assert.equal(errors.mock.callCount(), 0)
})
