// Open Backup UI v1.5.0
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const { test } = require('node:test')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  module._compile(outputText, file)
}
const { CacheSettingsStore, cacheSettingsStore } = require('../lib/server/cache-settings.ts')

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-backup-cache-settings-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'cache-settings.json')
  return { dir, file, store: new CacheSettingsStore(file) }
}

test('independent reporting workers pick up a saved interval and a reset to the default', async t => {
  const { dir, file, store } = fixture(t)
  const other = new CacheSettingsStore(file)
  assert.deepEqual(store.read(), { refreshMinutes: 60 })
  assert.equal(fs.existsSync(file), false)
  for (const refreshMinutes of [30, 31, 1, 1440]) {
    await store.save({ refreshMinutes })
    assert.deepEqual(other.read(), { refreshMinutes })
    assert.deepEqual(new CacheSettingsStore(file).read(), { refreshMinutes })
  }
  assert.deepEqual(fs.readdirSync(dir), ['cache-settings.json'])
  fs.unlinkSync(file)
  assert.deepEqual(other.read(), { refreshMinutes: 60 })
})

test('invalid configuration cannot replace the previously saved interval', async t => {
  const { file, store } = fixture(t)
  await store.save({ refreshMinutes: 45 })
  for (const refreshMinutes of [0, -1, 1.5, 1441, '30', null, true]) {
    await assert.rejects(store.save({ refreshMinutes }))
    assert.deepEqual(store.read(), { refreshMinutes: 45 })
  }
  await assert.rejects(store.save({ refreshMinutes: 60, unknown: true }))
  fs.writeFileSync(file, 'corrupt data')
  assert.throws(() => store.read())
})

test('settings API saves changes from the console, validates JSON and rejects cross-site writes', async t => {
  const { dir, store } = fixture(t)
  const originalCwd = process.cwd()
  const resolve = Module._resolveFilename
  t.mock.method(Module, '_resolveFilename', function (name, ...args) {
    return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', name.slice(2)) : name, ...args)
  })
  t.mock.method(cacheSettingsStore, 'read', () => store.read())
  t.mock.method(cacheSettingsStore, 'save', input => store.save(input))
  const originalKey = process.env.ENCRYPTION_KEY
  let route
  try {
    process.chdir(dir)
    process.env.ENCRYPTION_KEY = 'test-only-cache-settings'
    route = require('../app/api/settings/cache/route.ts')
  } finally {
    if (originalKey === undefined) delete process.env.ENCRYPTION_KEY
    else process.env.ENCRYPTION_KEY = originalKey
    process.chdir(originalCwd)
  }
  const { NextRequest } = require('next/server')
  const origin = 'http://localhost:3136'
  const put = (body, extra = {}) => route.PUT(new NextRequest(origin + '/api/settings/cache', {
    method: 'PUT', headers: { origin, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body),
  }))
  assert.equal(route.GET().headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await route.GET().json(), { refreshMinutes: 60 })
  assert.equal((await put({ refreshMinutes: 30 })).status, 200)
  assert.deepEqual(await route.GET().json(), { refreshMinutes: 30 })
  assert.equal((await put({ refreshMinutes: 45 }, { origin: 'https://unrelated.example' })).status, 403)
  assert.equal((await put({ refreshMinutes: 45 }, { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await put({ refreshMinutes: 0 })).status, 400)
  assert.equal((await put({ refreshMinutes: 45 }, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await put({ extra: 'x'.repeat(1300) })).status, 413)
  assert.deepEqual(await route.GET().json(), { refreshMinutes: 30 })
})
