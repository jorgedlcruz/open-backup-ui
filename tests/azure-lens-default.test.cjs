// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const { NextRequest } = require('next/server')

require.extensions['.ts'] = require.extensions['.tsx'] = (mod, file) => mod._compile(
  ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: {
    module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true,
  } }).outputText, file)

const { azureLenses, azureLensCookie, azureLensHref, defaultAzureLens, isAzureLens } = require('../lib/vbazure/navigation.ts')
const { lensCookie } = require('../lib/lens/navigation.ts')
const origin = 'https://backup.test'
const endpoint = origin + '/api/settings/azure-lens'
const landing = origin + '/vbazure'

// Keep the actual preference handlers and response cookies. Only Next's
// request-local cookie store and the page redirect need a harness.
let jar, route, page
const load = Module._load
try {
  Module._load = function (id, ...args) {
    if (id === 'next/headers') return { cookies:async () => jar }
    if (id === 'next/navigation') return { redirect:target => { throw Object.assign(new Error('redirect'), { target }) } }
    return load.call(this, id.startsWith('@/') ? path.join(__dirname, '..', id.slice(2)) : id, ...args)
  }
  route = require('../app/api/settings/azure-lens/route.ts')
  page = require('../app/(app)/vbazure/page.tsx').default
} finally {
  Module._load = load
}

function put(body, headers = {}, url = endpoint) {
  return route.PUT(new NextRequest(url, {
    method:'PUT', headers:{ host:new URL(url).host, origin, 'content-type':'application/json', ...headers },
    body:typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

async function checkLanding(cookie, view, target) {
  jar = new NextRequest(landing).cookies
  jar.set(lensCookie, 'capacity')
  if (cookie !== undefined) jar.set(azureLensCookie, cookie)
  const response = await route.GET()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await response.json(), { defaultView:view })
  await assert.rejects(page({ searchParams:Promise.resolve({}) }), { target })
}

test('Each Azure Lens preference selects its own registered route and leaves the VBR cookie alone', async () => {
  assert.equal(azureLensCookie, 'azure_lens_default')
  assert.notEqual(azureLensCookie, lensCookie)
  assert.deepEqual(azureLenses.map(lens => lens.id), ['overview', 'atlas', 'sla', 'readiness', 'costs', 'workers'])
  for (const { id, href } of azureLenses) {
    assert.equal(isAzureLens(id), true)
    assert.equal(defaultAzureLens(id), id)
    assert.equal(azureLensHref(id), href)
    const response = await put({ defaultView:id })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { defaultView:id })
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(response.cookies.getAll().map(c => c.name), [azureLensCookie])
    const saved = response.cookies.get(azureLensCookie)
    assert.equal(saved.value, id)
    assert.equal(saved.path, '/')
    assert.equal(saved.httpOnly, true)
    assert.equal(saved.secure, true)
    assert.equal(saved.sameSite, 'lax')
    assert.equal(saved.maxAge, 365 * 24 * 60 * 60)
    await checkLanding(saved.value, id, href)
  }
})

test('Missing, operational, VBR and invalid defaults fall back to the explicit Azure Overview route', async () => {
  for (const value of [undefined, '', 'jobs', 'objects', 'recovery', 'sessions', 'capacity', 'ATLAS', '/vbazure', '//other.test', 'https://other.test']) {
    assert.equal(isAzureLens(value), false)
    assert.equal(defaultAzureLens(value), 'overview')
    assert.equal(azureLensHref(value), '/vbazure/overview')
    await checkLanding(value, 'overview', '/vbazure/overview')
  }
})

test('Only a valid Azure Lens selection may set the cookie', async () => {
  for (const body of ['{', ' '.repeat(1000) + '{"defaultView":"sla"}', null, [], {}, { defaultView:['atlas'] }, { defaultView:'jobs' },
    { defaultView:'capacity' }, { defaultView:'//other.test' }, { defaultView:'sla', extra:true }]) {
    const response = await put(body)
    assert.equal(response.status, 400)
    assert.equal(response.headers.has('set-cookie'), false)
  }
})

test('Cross-site and mismatched-origin changes cannot set the Azure Lens cookie', async () => {
  for (const headers of [{ origin:'https://other.test' }, { origin:'http://backup.test' }, { 'sec-fetch-site':'cross-site' }]) {
    const response = await put({ defaultView:'atlas' }, headers)
    assert.equal(response.status, 403)
    assert.equal(response.headers.has('set-cookie'), false)
  }
})

test('The preference follows the public application origin on plain HTTP and behind a TLS proxy', async () => {
  const local = 'http://127.0.0.1:3136'
  const url = local + '/api/settings/azure-lens'
  const http = await put({ defaultView:'sla' }, { origin:local }, url)
  assert.equal(http.status, 200)
  assert.ok(!http.cookies.get(azureLensCookie).secure)
  const proxied = await put({ defaultView:'workers' }, { host:'backup.test', 'x-forwarded-proto':'https' }, url)
  assert.equal(proxied.status, 200)
  assert.equal(proxied.cookies.get(azureLensCookie).secure, true)
})
