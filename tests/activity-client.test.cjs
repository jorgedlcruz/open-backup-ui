// Open Backup UI v1.5.0
const test = require('node:test'), assert = require('node:assert/strict')
const fs = require('node:fs'), ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText.replace('"@/lib/utils/rate-limiter"', '"../utils/rate-limiter"'), file)
const {VeeamApiClient} = require('../lib/api/veeam-client.ts')
test('Activity uses the current connection and can open a restore session with a browser bearer', async t => {
  const calls = []
  let cookieSession = true
  t.mock.method(global,'fetch',async (path, init) => {
    const bearer = new Headers(init.headers).get('authorization')
    calls.push([new URL(path,'http://app.local').pathname,bearer])
    if (String(path).endsWith('/api/veeam/auth')) return Response.json({access_token:'test-token',expires_in:3600})
    return cookieSession || bearer === 'Bearer test-token' ? Response.json({id:1}) : Response.json({error:'Reconnect'}, {status:401})
  })
  const client = new VeeamApiClient(), path = '/api/vbr/activity/sessions/test'
  await client.requestActivity(path)
  assert.deepEqual(calls,[[path,null]])
  calls.length = 0; cookieSession = false
  await client.requestActivity(path)
  await client.requestActivity(path,{method:'POST'})
  assert.deepEqual(calls,[[path,null],['/api/veeam/auth',null],[path,'Bearer test-token'],[path,'Bearer test-token']])
  calls.length = 0
  await assert.rejects(new VeeamApiClient().requestActivity(path,{method:'POST'}))
  assert.deepEqual(calls,[[path,null]]) // A command is never retried after failure.
})
test('Recovery Center reads the standalone source-scoped feed through the authenticated client',async t=>{
  const paths=[]
  t.mock.method(global,'fetch',async path=>{paths.push(path);return Response.json({history:[],mounts:[],batches:[]})})
  const client=new VeeamApiClient(),path='/api/vbr/recovery-center?sourceKey='+'a'.repeat(64)
  assert.deepEqual((await client.requestActivity(path)).history,[])
  await assert.rejects(client.requestActivity(path,{method:'POST'}),/Invalid Activity path/)
  await assert.rejects(client.requestActivity('/api/vbr/recovery-center/other'),/Invalid Activity path/)
  assert.deepEqual(paths,[path])
})

test('Pulse uses its selected VBR session for both inventory reads without pre-authentication',async t=>{
  const client = new VeeamApiClient()
  const signal = new AbortController().signal
  const calls = []
  let status = 200
  t.mock.method(global, 'fetch', async (path, init) => {
    const url = new URL(path, 'http://app.local')
    const bearer = new Headers(init.headers).get('authorization')
    calls.push([url.pathname + url.search, bearer])
    if (url.pathname === '/api/veeam/auth') return Response.json({access_token:'test-bearer',expires_in:3600})
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.signal, signal)
    return Response.json({}, {status: bearer === 'Bearer test-bearer' ? 200 : status})
  })
  await Promise.all([client.getPulseSummaryPart('vbr', 'inventory', 'jobs', 14, signal), client.getPulseWorkloads('vbr', signal, true)])
  assert.deepEqual(calls, [
    ['/api/vbr/protected-data?summary=true&view=overview',null],
    ['/api/vbr/pulse-workloads?refresh=true',null],
  ])
  calls.length = 0
  status = 403
  await assert.rejects(client.getPulseSummaryPart('vbr', 'inventory', 'jobs', 14, signal), {status:403})
  const inventoryPath = '/api/vbr/protected-data?summary=true&view=overview'
  assert.deepEqual(calls, [[inventoryPath,null]])
  calls.length = 0
  status = 401
  await client.getPulseWorkloads('vbr', signal, false)
  assert.deepEqual(calls, [['/api/vbr/pulse-workloads',null],['/api/veeam/auth',null],['/api/vbr/pulse-workloads','Bearer test-bearer']])
  await assert.rejects(client.requestActivity(inventoryPath), /Invalid Activity path/)
})

test('Pulse snapshots and refreshes use selected product sessions and request only aggregate data', async t => {
  const client = new VeeamApiClient()
  const signal = new AbortController().signal
  const snapshot = {history:{}}
  const section = {updatedAt:'2026-11-28T00:00:00Z',value:{complete:true}}
  const calls = []
  t.mock.method(global,'fetch',async (path, init) => {
    assert.equal(init.signal, signal)
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.redirect, 'manual')
    assert.equal(init.method || 'GET', 'GET')
    const url = new URL(path, 'https://app.test')
    const bearer = new Headers(init.headers).get('Authorization')
    assert.equal(bearer, url.pathname.startsWith('/api/vbr/') ? 'Bearer vbr-test' : null)
    calls.push([url.pathname,Object.fromEntries(url.searchParams)])
    return Response.json(url.pathname.endsWith('/pulse-summary') ? snapshot : section)
  })
  client.setToken('vbr-test')
  for (const platform of ['vbr','vbm']) {
    calls.length = 0
    assert.deepEqual(await client.getPulseSnapshot(platform, signal), snapshot)
    for (const part of ['inventory','missed','history']) {
      assert.deepEqual(await client.getPulseSummaryPart(platform, part, 'objects', 30, signal, true), section)
    }
    const refresh = {summary:'true', refresh:'true'}
    assert.deepEqual(calls, [
      [`/api/${platform}/pulse-summary`, {}],
      [platform === 'vbr' ? '/api/vbr/protected-data' : '/api/vbm/protected-operations', {...refresh,view:'overview'}],
      [`/api/${platform}/pulse-workloads`, refresh],
      [platform === 'vbr' ? '/api/vbr/activity/protection-history' : '/api/vbm/protection-history', {...refresh,mode:'objects',days:'30'}],
    ])
  }
})

test('denied Pulse reads retain their HTTP status and never return a cached response as an empty result', async t => {
  const client = new VeeamApiClient()
  const signal = new AbortController().signal
  const paths = []
  let status = 401
  t.mock.method(console, 'error', () => {})
  t.mock.method(global, 'fetch', async path => {
    const url = new URL(path, 'https://app.test')
    paths.push(url.pathname)
    return Response.json({error:'No session'},{status})
  })
  await assert.rejects(client.getPulseSnapshot('vbr', signal), {status:401})
  assert.deepEqual(paths, ['/api/vbr/pulse-summary','/api/veeam/auth'])
  for (const code of [401,403,502]) {
    status = code
    paths.length = 0
    await assert.rejects(client.getPulseSnapshot('vbm', signal), {status:code})
    assert.deepEqual(paths, ['/api/vbm/pulse-summary'])
  }
})
