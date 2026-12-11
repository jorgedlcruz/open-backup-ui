// Open Backup UI v1.5.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const compile = file => ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText
require.extensions['.ts'] = (module, file) => module._compile(compile(file), file)
const { readCacheScope } = require('../lib/server/read-cache-scope.ts')

function schedule(options) {
  const file = require.resolve('../lib/server/inspection-warm-schedule.ts'), localRequire = createRequire(file)
  const api = {}
  vm.runInNewContext(compile(file), { exports: api, console: { info() {}, warn() {} },
    require: key => key === './inspection-warm-source' ? {} : localRequire(key) }, { filename: file })
  return api.inspectionWarmSchedule(options)
}

test('startup, partial continuations and interval changes warm both session windows without overlapping reads', async () => {
  let time = Date.parse('2026-12-10T12:00:00Z'), cadence = 3_600_000, binding, resume
  const calls = []
  const tick = schedule({ now: () => time, interval: () => cadence, source: () => binding,
    warm: async (_binding, days, refresh) => {
      calls.push(days)
      assert.equal(refresh, false)
      if (calls.length === 1) await new Promise(resolve => { resume = resolve })
      return { pending: calls.length === 2, usable: true }
    } })
  await tick()
  assert.deepEqual(calls, [])
  binding = { id: 'vbr', scope: 'first' }
  const cold = tick()
  await tick()
  assert.deepEqual(calls, [7])
  resume()
  await cold
  assert.deepEqual(calls, [7, 30, 30])
  time += 65_000
  await tick()
  assert.equal(calls.length, 3)
  cadence = 60_000
  await tick()
  assert.deepEqual(calls.slice(3), [7, 30])
  time += 60_000
  cadence = 3_600_000
  await tick()
  assert.equal(calls.length, 5)
  binding = { id: 'vbr', scope: 'second' }
  await tick()
  assert.deepEqual(calls.slice(5), [7, 30])
  cadence = 86_400_000
  time = Date.parse('2026-12-11T00:00:02Z')
  await tick()
  assert.deepEqual(calls.slice(7), [7, 30])
})

test('a failed workload window backs off independently while the other stays warm', async () => {
  let time = 0
  const calls = []
  const tick = schedule({ now: () => time, interval: () => 3_600_000, source: () => ({ id: 'vbr', scope: 'saved' }),
    warm: async (_binding, days) => {
      calls.push(days)
      if (calls.length === 1) throw new Error('upstream timed out')
      return { pending: false, usable: true }
    } })
  await tick()
  time = 59_999
  await tick()
  assert.deepEqual(calls, [7, 30])
  time++
  await tick()
  assert.deepEqual(calls, [7, 30, 7])
})

function fixture() {
  const file = require.resolve('../lib/server/inspection-warm-source.ts'), localRequire = createRequire(file)
  const state = {
    source: { id: 'vbr', platform: 'vbr', protocol: 'https', host: 'backup.test', port: 9419,
      username: 'operator', password: 'fixture-only' },
    calls: [], loads: [], invalidated: [], denied: false, rotate: false,
  }
  const fetch = async (url, request) => {
    state.calls.push({ url, request })
    if (url.pathname === '/api/v1/serverInfo') return Response.json({ name: 'VBR', vbrId: 'fixture', buildVersion: '13.2.0.29' })
    return Response.json({}, { status: state.denied ? 403 : 200 })
  }
  const mocks = {
    './config-store': { configStore: { getVbr: () => state.source, getById: id => state.source?.id === id ? state.source : null } },
    './capacity-collector': { configuredScope: source => {
      const destination = new URL(source.protocol + '://' + source.host + ':' + source.port)
      return { destination, scope: readCacheScope(destination.href, '', source) }
    } },
    './token-manager': { tokenManager: { getToken: async () => 'token-' + state.source.username } },
    '../vbr/compatible-fetch': { fetchVbrCompatible: fetch },
    '../protection-inspection/cache': {
      inspectionSnapshotUsable: () => true,
      invalidateInspectionWorkloadScope: scope => state.invalidated.push(scope),
      readInspection: async (read, mode, days, context) => {
        state.loads.push({ mode, days, context })
        if (state.rotate) {
          state.source = { ...state.source, password: 'changed' }
          await read('/api/v1/backupObjects')
        }
        return { azureMembershipPending: true }
      },
    },
  }
  const api = {}
  vm.runInNewContext(compile(file), { exports: api, require: key => mocks[key] || localRequire(key), fetch, URL, AbortController, AbortSignal }, { filename: file })
  return { ...api, state }
}

test('the warmer uses the foreground cache identity for the active VBR registration and never falls back to another platform', async () => {
  const { activeInspectionWarmSource, warmInspectionWindow, state } = fixture()
  const operator = activeInspectionWarmSource()
  state.source = { ...state.source, authMethod: 'application', username: 'viewer' }
  const binding = activeInspectionWarmSource()
  assert.equal(binding.scope, readCacheScope('https://backup.test:9419/', '', state.source))
  assert.notEqual(binding.scope, operator.scope)
  await assert.rejects(warmInspectionWindow(operator, 7, false), { status: 409 })
  assert.equal(state.calls.length, 0)
  const result = await warmInspectionWindow(binding, 30, false)
  assert.equal(result.pending, true)
  const [{ mode, days, context }] = state.loads
  assert.equal(mode, 'tasks')
  assert.equal(days, 30)
  assert.equal(context.scope, binding.scope)
  assert.equal(context.revision, '1.3-rev3')
  assert.equal(context.background, true)
  assert.equal(context.inventoryContext.serverCredentials, false)
  assert.deepEqual(state.calls.map(call => call.url.pathname), ['/api/v1/serverInfo', '/api/v1/taskSessions'])
  assert.ok(state.calls.every(({ url, request }) => url.origin === 'https://backup.test:9419' &&
    request.headers.Authorization === 'Bearer token-viewer' && request.redirect === 'error'))
  state.source = { ...state.source, platform: 'vb365' }
  assert.equal(activeInspectionWarmSource(), undefined)
  state.source = null
  assert.equal(activeInspectionWarmSource(), undefined)
})

test('revoked access prevents warming and a credential switch cancels an in-flight load', async () => {
  const { activeInspectionWarmSource, warmInspectionWindow, state } = fixture()
  const binding = activeInspectionWarmSource()
  state.denied = true
  await assert.rejects(warmInspectionWindow(binding, 7, false), { status: 403 })
  assert.equal(state.loads.length, 0)
  assert.deepEqual(state.invalidated, [binding.scope])
  state.denied = false
  state.rotate = true
  await assert.rejects(warmInspectionWindow(binding, 7, false), { status: 409 })
  assert.equal(state.loads[0].context.signal.aborted, true)
  assert.deepEqual(state.invalidated, [binding.scope, binding.scope])
  assert.ok(state.calls.every(call => call.url.pathname !== '/api/v1/backupObjects'))
})
