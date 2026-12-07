// Open Backup UI v1.4.0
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
