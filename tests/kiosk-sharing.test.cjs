// Open Backup UI v1.6.0
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), ts = require('typescript'), vm = require('node:vm'), assert = require('node:assert/strict'), { test } = require('node:test')
const compile = file => ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
require.extensions['.ts'] = (mod, file) => mod._compile(compile(file), file)
const model = require('../lib/labs/model.ts'), presentation = require('../lib/labs/presentation.ts'), catalog = require('../lib/labs/catalog.ts'), { chartModel } = require('../lib/labs/chart.ts')
const fixture = (source = 'history', view = 'bar') => model.createWidget(source, view, { x: 20, y: 20, w: 600, h: 400 }, 'widget')
const dataset = (source, rows) => ({ rows, fields: catalog.fieldsFor(source), available: true, complete: true, warnings: ['Private host diagnostic'], sourceName: 'PRIVATE-HOST', fetchedAt: '2026-10-30T00:00:00Z' })
const load = (file, mocks = {}, globals = {}) => {
  const exports = {}, real = require('node:module').createRequire(path.resolve(file))
  vm.runInNewContext(compile(file), { exports, require: key => key in mocks ? mocks[key] : real(key), process, Buffer, URL, Headers, AbortController, setTimeout, clearTimeout, ...globals }, { filename: file })
  return exports
}
const plain = value => JSON.parse(JSON.stringify(value))

test('object cards fold repeated events by identity, expose mixed state, and can show individual records', () => {
  const data = dataset('malware', [{ id: 'event-a', objectId: 'object-a', name: 'Workload', status: 'Active', severity: 'Critical', time: '2026-10-29' }, { id: 'event-b', objectId: 'object-a', name: 'Workload', status: 'Resolved', severity: 'Warning', time: '2026-10-30' }, { id: 'event-c', objectId: 'object-b', name: 'Workload', status: 'Active', severity: 'Critical' }])
  const widget = fixture('malware', 'grid'), nodes = presentation.prepareWidget(data, widget).nodes
  assert.equal(nodes.length, 2); assert.equal(nodes[0].count, 2); assert.equal(nodes[0].detail, 'Mixed'); assert.equal(nodes[0].time, '2026-10-30'); assert.equal(nodes[0].values.count, 2)
  assert.equal(presentation.prepareWidget(data, { ...widget, gridMode: 'records' }).nodes.length, 3)
  assert.equal(presentation.prepareWidget(data, { ...widget, query: 'Resolved' }).nodes.length, 1)
})

test('public tables and grids contain only displayed data, never private records or diagnostics', () => {
  const data = dataset('malware', [{ id: 'secret-event', objectId: 'secret-object', name: 'Visible workload', details: 'SECRET EVIDENCE', severity: 'Critical', status: 'Active' }, { id: 'filtered-event', name: 'HIDDEN WORKLOAD', status: 'Resolved' }])
  const base = { ...fixture('malware', 'table'), columns: ['name', 'status'], query: 'Active', searchField: 'status' }
  const table = presentation.prepareWidget(data, base, true)
  assert.deepEqual(table.rows, [{ name: 'Visible workload', status: 'Active' }]); assert.deepEqual(table.warnings, [])
  const grid = presentation.prepareWidget(data, { ...base, view: 'grid' }, true)
  assert.equal(grid.nodes[0].count, 1); assert.equal(grid.nodes[0].records, undefined)
  for (const result of [table, grid]) for (const secret of ['secret-event', 'secret-object', 'SECRET EVIDENCE', 'HIDDEN WORKLOAD', 'Private host diagnostic', 'PRIVATE-HOST']) assert.ok(!JSON.stringify(result).includes(secret), secret)
  const safe = presentation.publicWidget({ ...base, filters: [{ field: 'name', op: 'not', value: 'SECRET-FILTER' }], hiddenSeries: ['SECRET-SERIES'], seriesNames: { 'secret-id': 'secret-alias' } })
  assert.deepEqual(safe.filters, []); assert.equal(safe.query, ''); assert.deepEqual(safe.seriesNames, {})
})

test('public split charts omit hidden series values, IDs, aggregate totals and source rows', () => {
  const data = dataset('history', [{ jobId: 'private-id', jobName: 'VISIBLE', time: '2026-10-30', duration: 10 }, { jobId: 'hidden-id', jobName: 'SECRET-JOB', time: '2026-10-30', duration: 9999 }])
  const widget = { ...fixture('history', 'line'), metrics: ['duration'] }, hidden = chartModel(data.rows, data, widget).series.find(s => s.name === 'SECRET-JOB')
  const result = presentation.prepareWidget(data, { ...widget, hiddenSeries: [hidden.id] }, true)
  assert.equal(result.chart.series.length, 1); assert.equal(result.chart.series[0].value, 10)
  for (const secret of ['private-id', 'hidden-id', 'SECRET-JOB', '9999', '10009']) assert.ok(!JSON.stringify(result).includes(secret), secret)
  assert.deepEqual(result.rows, []); assert.deepEqual(result.cards, []); assert.equal(result.chart.points[0].duration, undefined)
})

test('version two layouts inherit Branding, grouped cards and validated refresh preferences', () => {
  const widget = { ...fixture('malware', 'grid'), palette: 'atelier' }; delete widget.gridMode
  const board = model.parseBoard(JSON.stringify({ version: 2, name: 'Saved kiosk', widgets: [widget] }))
  assert.equal(board.version, 3); assert.equal(board.widgets[0].palette, 'brand'); assert.equal(board.widgets[0].gridMode, 'groups'); assert.deepEqual(board.refresh, { enabled: false, seconds: 60 })
  assert.equal(model.boardSchema.safeParse({ ...board, refresh: { enabled: true, seconds: 1 } }).success, false)
})

test('single-measure public charts do not export unused measures or all-hidden values', () => {
  const data = dataset('repositories', [{ id: 'repo-id', name: 'Visible repo', used: 10, capacity: 987654321 }])
  const widget = { ...fixture('repositories', 'donut'), metrics: ['used', 'capacity'] }
  const result = presentation.prepareWidget(data, widget, true)
  assert.equal(result.chart.series.length, 1); assert.equal(result.chart.points[0].used, 10)
  assert.ok(!JSON.stringify(result).includes('987654321'))
  const hidden = chartModel(data.rows, data, widget).series.map(s => s.id)
  const empty = presentation.prepareWidget(data, { ...widget, hiddenSeries: hidden }, true)
  assert.equal(empty.chart.series.length, 0); assert.equal(empty.chart.points.length, 0); assert.equal(empty.chart.visible.length, 0)
})

test('unavailable sources and incompatible-unit charts do not export unrendered readings', () => {
  const data = dataset('repositories', [{ id: 'repo-id', name: 'Visible repo', used: 10, utilization: 987654321 }])
  const widget = { ...fixture('repositories', 'bar'), metrics: ['used', 'utilization'] }
  const result = presentation.prepareWidget(data, widget, true)
  assert.equal(result.chart.units.length, 2); assert.deepEqual(result.chart.points, []); assert.deepEqual(result.chart.series, [])
  assert.ok(!JSON.stringify(result).includes('987654321'))
  const unavailable = presentation.prepareWidget({ ...data, available: false }, { ...widget, view: 'grid' }, true)
  assert.equal(unavailable.available, false); assert.deepEqual(unavailable.nodes, []); assert.equal(unavailable.matching, 0)
})

test('share ownership, password rotation, brute-force limits, persistence and revocation', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kiosk-sharing-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const store = load('lib/server/kiosk-shares.ts', {}, { process: { ...process, cwd: () => root } })
  const owner = store.opaqueToken(), source = { id: 'saved-source', binding: 'source-binding', platform: 'vbr' }, input = { board: { ...model.emptyBoard(), widgets: [fixture()] }, theme: {}, mode: 'dark', access: 'password', password: 'synthetic-password' }
  const record = await store.publishShare(owner, source, input)
  assert.equal(store.validToken(record.id), true); assert.notEqual(record.owner, owner); assert.equal(record.password.hash.length, 128)
  assert.ok(!JSON.stringify(record).includes('synthetic-password')); assert.ok(!JSON.stringify(record).includes(owner))
  assert.equal((await store.listShares(owner, source.id)).length, 1); assert.equal((await store.listShares(store.opaqueToken(), source.id)).length, 0)
  await assert.rejects(() => store.publishShare(store.opaqueToken(), source, input, record.id), { status: 404 })
  await assert.rejects(() => store.revokeShare(record.id, owner, 'other-source'), { status: 404 })
  assert.equal(store.canView(record), false)
  await assert.rejects(() => store.unlockShare(record.id, 'wrong'), { status: 401 })
  const unlocked = await store.unlockShare(record.id, input.password)
  assert.equal(store.canView(record, unlocked.ticket), true); assert.equal(store.canView(record, unlocked.ticket + 'a'), false)
  assert.equal(store.canView(record, store.accessTicket(record, Date.now() - 100)), false)
  const republished = await store.publishShare(owner, source, { ...input, password: undefined }, record.id)
  assert.equal(store.canView(republished, unlocked.ticket), true)
  const rotated = await store.publishShare(owner, source, { ...input, password: 'replacement-password' }, record.id)
  assert.equal(store.canView(rotated, unlocked.ticket), false)
  for (let i = 0; i < 10; i++) await assert.rejects(() => store.unlockShare(record.id, 'wrong'), { status: 401 })
  await assert.rejects(() => store.unlockShare(record.id, 'replacement-password'), { status: 429 })
  const publicRecord = await store.publishShare(owner, source, { ...input, access: 'public', password: undefined }, record.id)
  assert.equal(store.canView(publicRecord), true); assert.equal(publicRecord.password, null)
  const persisted = load('lib/server/kiosk-shares.ts', {}, { process: { ...process, cwd: () => root } })
  assert.equal((await persisted.readShare(record.id)).revision, publicRecord.revision)
  await store.revokeShare(record.id, owner, source.id); assert.equal(await store.readShare(record.id), null)
  await assert.rejects(() => store.readShare('../../sources'), { status: 404 })
})

test('public hostname only permits viewer, data GET, unlock POST and static assets', () => {
  const { publicPathAllowed, configuredPublicOrigin } = require('../lib/labs/sharing.ts'), id = 'a'.repeat(43)
  for (const route of [`/share/kiosk/${id}`, `/api/public/kiosks/${id}`, '/_next/static/chunks/app.js', '/favicon.ico']) assert.equal(publicPathAllowed(route, 'GET'), true)
  assert.equal(publicPathAllowed(`/api/public/kiosks/${id}/unlock`, 'POST'), true)
  for (const route of ['/labs', '/connect', '/api/labs/shares', '/api/config', '/api/vbr/operations', '/api/proxy', '/api/public/kiosks/../config']) assert.equal(publicPathAllowed(route, 'GET'), false)
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal(publicPathAllowed(`/api/public/kiosks/${id}`, method), false)
  assert.equal(configuredPublicOrigin('https://kiosk.example'), 'https://kiosk.example')
  for (const url of ['file:///tmp', 'https://u:p@kiosk.example', 'https://kiosk.example/path', 'https://kiosk.example/?x']) assert.throws(() => configuredPublicOrigin(url))
})

test('public route enforces passwords before reading, ignores query overrides, and rechecks revocation', async () => {
  const store = require('../lib/server/kiosk-shares.ts'), id = 'a'.repeat(43), record = { id, revision: 'v1', password: { hash: 'x' }, accessSecret: 'secret' }
  let reads = 0, removed = false
  const h = load('app/api/public/kiosks/[id]/route.ts', {
    '@/lib/server/kiosk-shares': { ...store, readShare: async () => removed ? null : record },
    '@/lib/server/kiosk-http': { ACCESS_COOKIE: 'access', json: (body, status = 200) => ({ body, status }), failure: error => ({ status: error.status }) },
    '@/lib/server/kiosk-reader': { shareSource: () => {}, readPublicKiosk: async actual => { assert.equal(actual, record); reads++; removed = true; return { widgets: [] } } },
  })
  const request = ticket => ({ cookies: { get: () => ({ value: ticket }) }, nextUrl: new URL('https://kiosk.example/api/public/kiosks/' + id + '?source=evil&range=30d') }), context = { params: Promise.resolve({ id }) }
  assert.equal((await h.GET(request(), context)).status, 401); assert.equal(reads, 0)
  assert.equal((await h.GET(request(store.accessTicket(record)), context)).status, 404); assert.equal(reads, 1)
})

test('public reader uses only bound saved credentials and GET; caches without accepting source changes', async () => {
  const store = require('../lib/server/kiosk-shares.ts'), original = { id: 'synthetic-source', protocol: 'https', host: 'synthetic.invalid', port: 9419, username: 'reader', password: 'never-export' }
  let source = { ...original, platform: 'vbr' }, calls = 0, requested
  const fixtureFetch = async (url, options) => { calls++; requested = { url: url.href, options }; return { ok: true, json: async () => ({}) } }
  const h = load('lib/server/kiosk-reader.ts', {
    './forecast-cache': {}, './capacity-collector': {},
    '../vbr/compatible-fetch': {fetchVbrCompatible: fixtureFetch},
    './config-store': { configStore: { getById: id => { assert.equal(id, original.id); return source } } },
    './token-manager': { tokenManager: { getToken: async id => { assert.equal(id, original.id); return 'private-token' } } },
    '../operations/load': { loadOperations: async read => { await read('/api/v1/jobs'); return { sourceName: '', fetchedAt: '', warnings: [], jobs: { data: [{ id: 'id', name: 'Visible job', status: 'Working' }], available: true, complete: true } } } },
  }, { fetch: fixtureFetch })
  const record = { id: 'a'.repeat(43), sourceId: original.id, sourceBinding: store.sourceBinding(original), revision: 'v1', updatedAt: '', theme: {}, mode: 'dark', board: { ...model.emptyBoard(), widgets: [fixture('jobs', 'grid')] } }
  const result = await h.readPublicKiosk(record)
  assert.equal(calls, 1); assert.equal(requested.options.method, 'GET'); assert.equal(requested.options.redirect, 'error'); assert.equal(requested.url, 'https://synthetic.invalid:9419/api/v1/jobs')
  assert.ok(!JSON.stringify(result).includes('private-token')); assert.ok(!JSON.stringify(result).includes('never-export')); assert.ok(!JSON.stringify(result).includes('synthetic.invalid'))
  await h.readPublicKiosk(record); assert.equal(calls, 1)
  source = { ...source, host: 'changed.invalid' }
  assert.throws(() => h.readPublicKiosk(record), { status: 503 })
})

test('the guest hostname shares the UI port and serves only its viewer surface', () => {
  const { kioskOriginForEditor } = require('../lib/labs/sharing.ts')
  const { NextRequest } = require('next/server')
  const { middleware } = load('middleware.ts', {}, { process: { env: {} } })
  const editor = 'http://127.0.0.1:3131', guest = 'http://kiosk.localhost:3131', id = 'a'.repeat(43)
  const page = '/share/kiosk/' + id, data = '/api/public/kiosks/' + id
  function visit(origin, path, method = 'GET', headers = {}) {
    return middleware(new NextRequest(origin + path, { method, headers: { host: new URL(origin).host, ...headers } }))
  }
  assert.equal(kioskOriginForEditor(editor, null), guest)
  assert.equal(kioskOriginForEditor('http://192.0.2.1:3131', null), null)
  assert.equal(kioskOriginForEditor('https://console.example:8443', 'https://viewer.example:8443'), 'https://viewer.example:8443')
  for (const path of ['/', '/connect', '/settings', '/overview/kiosk-builder', '/vbr/kiosk-builder', '/api/labs/shares', '/api/labs/m365', '/api/labs/azure']) {
    assert.equal(visit(guest, path).status, 404, path)
  }
  assert.equal(visit(editor, '/connect').status, 200)
  assert.equal(visit(editor, page).status, 404)
  assert.equal(visit(guest, page).status, 200)
  assert.equal(visit(guest, data, 'DELETE').status, 404)
  assert.equal(visit(guest, data + '/unlock', 'POST').status, 200)
  const ticket = '1234567890123.' + 'b'.repeat(43)
  const headers = visit(guest, data, 'GET', { cookie: 'veeam_source_id=owner; kiosk-view-access=' + ticket, authorization: 'Bearer fixture' }).headers
  assert.equal(headers.get('x-middleware-request-cookie'), 'kiosk-view-access=' + ticket)
  assert.equal(headers.get('x-middleware-request-authorization'), null)
})

test('sharing HTTP rejects cross-origin writes and oversized streamed bodies', async () => {
  const h = load('lib/server/kiosk-http.ts', { './config-store': { configStore: {} } })
  const request = headers => ({ nextUrl: new URL('http://internal:3000'), headers: new Headers({ host: 'backup.example', 'x-forwarded-proto': 'https', origin: 'https://backup.example', ...headers }) })
  assert.doesNotThrow(() => h.sameOrigin(request({})))
  for (const headers of [{ origin: 'https://evil.example' }, { origin: '' }, { 'sec-fetch-site': 'cross-site' }, { origin: 'https://evil.example', 'x-forwarded-host': 'evil.example' }]) assert.throws(() => h.sameOrigin(request(headers)), { status: 403 })
  const large = new Request('https://backup.example', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: 'a'.repeat(2000) }) })
  await assert.rejects(() => h.readBody(large, 1024), { status: 413 })
  assert.equal(plain(h.cookieOptions(request({}))).httpOnly, true); assert.equal(plain(h.cookieOptions(request({}))).secure, true)
})

test('management API binds publication to the saved source and owner cookie, never public input', async () => {
  const store = require('../lib/server/kiosk-shares.ts'), { NextRequest } = require('next/server')
  const savedSource = { id: 'trusted-source', platform: 'vbr', password: 'private', host: 'private.invalid', protocol: 'https', port: 9419, username: 'reader' }
  const http = load('lib/server/kiosk-http.ts', { './config-store': { configStore: { getAll: () => [savedSource], getById: id => id === savedSource.id ? savedSource : null } } }, { process: { ...process, env: { ...process.env, KIOSK_PUBLIC_ORIGIN: 'https://kiosk.example' } } })
  const stored = [], removed = [], apiStore = { ...store,
    publishShare: async (owner, source, input, id) => { const prior = id && stored.find(r => r.id === id); if (id && prior?.owner !== store.digest(owner)) throw new store.ShareError('Not found', 404); const record = { id: id ?? store.opaqueToken(), owner: store.digest(owner), sourceId: source.id, sourceBinding: source.binding, board: input.board, password: input.access === 'password' ? { hash: 'secret-hash' } : null, updatedAt: 'now' }; stored.push(record); return record },
    listShares: async (owner, sourceId) => stored.filter(r => r.owner === store.digest(owner) && r.sourceId === sourceId),
    revokeShare: async (id, owner, sourceId) => { removed.push({ id, owner, sourceId }) },
  }
  const modules = { '@/lib/server/kiosk-shares': apiStore, '@/lib/server/kiosk-http': http }
  const collection = load('app/api/labs/shares/route.ts', modules), single = load('app/api/labs/shares/[id]/route.ts', modules)
  const input = { board: { ...model.emptyBoard(), widgets: [fixture()] }, theme: {}, mode: 'dark', access: 'password', password: 'synthetic-password', sourceId: 'attacker-source' }
  const request = (method, body, owner) => new NextRequest('https://console.example/api/labs/shares', { method, headers: { origin: 'https://console.example', host: 'console.example', 'content-type': 'application/json', cookie: `veeam_source_id=${savedSource.id}${owner ? `; kiosk-share-owner=${owner}` : ''}` }, ...(body ? { body: JSON.stringify(body) } : {}) })
  const created = await collection.POST(request('POST', input)), payload = await created.json(), owner = created.cookies.get(http.OWNER_COOKIE).value
  assert.equal(created.status, 201); assert.equal(payload.share.protected, true); assert.equal(stored[0].sourceId, savedSource.id); assert.equal(stored[0].sourceBinding, store.sourceBinding(savedSource))
  for (const secret of ['secret-hash', 'synthetic-password', 'private.invalid', owner]) assert.ok(!JSON.stringify(payload).includes(secret))
  assert.equal((await (await collection.GET(request('GET', null, owner))).json()).shares.length, 1)
  assert.equal((await (await collection.GET(request('GET'))).json()).shares.length, 0)
  const context = { params: Promise.resolve({ id: payload.share.id }) }
  assert.equal((await single.PUT(request('PUT', input), context)).status, 404)
  assert.equal((await single.PUT(request('PUT', input, store.opaqueToken()), context)).status, 404)
  assert.equal((await single.PUT(request('PUT', input, owner), context)).status, 200)
  assert.equal((await single.DELETE(request('DELETE', null, owner), context)).status, 200)
  assert.equal(removed[0].sourceId, savedSource.id); assert.equal(removed[0].owner, owner)
})

test('Microsoft 365 totals distinguish zero, missing evidence and incomplete collections', async () => {
  const { loadM365Dataset } = require('../lib/labs/m365-data.ts')
  const page = results => ({ results, totalCount: results.length })
  const privateRow = { id: 'private-id', name: 'private-name', email: 'private-mail', licenseID: 'private-license', organizationId: 'private-tenant' }
  const read = async path => {
    const url = new URL(path, 'https://fixture.invalid')
    switch (url.pathname) {
      case '/v8/License': return { ...privateRow, totalNumber: 20, usedNumber: 25 }
      case '/v8/ProtectedUsers': return page([privateRow, { ...privateRow, organizationId: 'another-tenant' }])
      case '/v8/ProtectedSites': throw Error('private-denied')
      case '/v8/ProtectedTeams': return page([privateRow, privateRow])
      case '/v8/ProtectedGroups': return page([])
      case '/v8/Jobs': return page(['Succeeded', 'Succeeded', 'Warning', 'private-status', null].map((lastStatus, i) => ({ ...privateRow, id: 'private-job-' + i, lastStatus })))
      default: throw Error('Unexpected fixture read: ' + path)
    }
  }
  const [license, workloads, jobs] = await Promise.all(['m365Licenses', 'm365Protection', 'm365Jobs'].map(source => loadM365Dataset(read, source)))
  assert.equal(license.rows[0].remaining, -5); assert.equal(license.rows[0].utilization, 125)
  const protectedCounts = Object.fromEntries(workloads.rows.map(row => [row.name, row.workloads]))
  assert.deepEqual(protectedCounts, { Users: 2, Groups: 0, Sites: null, Teams: 1 })
  assert.equal(workloads.complete, false); assert.equal(workloads.rows.find(row => row.name === 'Teams').status, 'Partial evidence')
  assert.deepEqual(Object.fromEntries(jobs.rows.map(row => [row.name, row.jobs])), { Success: 2, Warning: 1, Failed: 0, Running: 0, Stopped: 0, Other: 1, Unknown: 1 })
  assert.ok(!JSON.stringify([license, workloads, jobs]).includes('private-'))
  const empty = await loadM365Dataset(async () => page([]), 'm365Jobs')
  assert.ok(empty.available && empty.complete); assert.ok(empty.rows.length && empty.rows.every(row => row.jobs === 0))
  const missing = await loadM365Dataset(async () => ({}), 'm365Licenses')
  assert.equal(missing.available, false); assert.equal(missing.rows[0].consumed, null)
  const partial = await loadM365Dataset(async () => page([{ id: 'same', lastStatus: 'Failed' }, { id: 'same', lastStatus: 'Failed' }]), 'm365Jobs')
  assert.equal(partial.complete, false); assert.deepEqual(partial.rows, [{ id: 'Failed', name: 'Failed', status: 'Failed', jobs: 1 }])
})

const azureInventory = {
  asOf: '2026-10-30T00:00:00Z', warnings: [], license: { type: 'private-license', used: 3, total: 12 },
  objects: [
    { name: 'private-vm', type: 'Virtual machine', protection: ['Snapshot', 'Backup', 'Backup'] },
    { name: 'private-vm-2', type: 'Virtual machine', protection: ['Archive', 'Backup'] },
    { name: 'private-unknown', type: 'private-type', protection: [] },
  ],
  policies: [
    { name: 'private-policy', status: 'warning', mode: 'Classic' },
    { name: 'private-sla', status: 'warning', mode: 'SLA' },
  ],
}
test('Azure kiosk datasets expose counts by object, protection and policy mode with no upstream identity', () => {
  const { azureDataset } = require('../lib/labs/azure-data.ts')
  const data = Object.fromEntries(model.widgetSourcesFor(false, false, true).map(({ id }) => [id, azureDataset(azureInventory, id)]))
  assert.deepEqual(presentation.prepareWidget(data.azureLicenses, fixture('azureLicenses', 'kpi')).cards[0].values,
    { consumed: 3, licensed: 12, remaining: 9, utilization: 25 })
  const counts = key => Object.fromEntries(data[key].rows.map(row => [row.name, row.workloads]))
  assert.equal(counts('azureObjects')['Virtual machine'], 2)
  assert.equal(counts('azureObjects').Other, 1)
  assert.deepEqual(counts('azureProtection'), { Snapshot: 1, Backup: 2, Archive: 1, Continuous: 0, Unconfirmed: 1 })
  assert.deepEqual(data.azurePolicies.rows.find(row => row.name === 'Warning'), { id: 'warning', name: 'Warning', status: 'Warning', policies: 2, classic: 1, sla: 1 })
  const noLicense = azureDataset({ ...azureInventory, license: { used: 0 } }, 'azureLicenses')
  assert.equal(noLicense.complete, false); assert.equal(noLicense.rows[0].consumed, 0); assert.equal(noLicense.rows[0].licensed, null)
  const partial = azureDataset({ ...azureInventory, objects: [], warnings: ['private-host'] }, 'azureObjects')
  assert.equal(partial.available, false); assert.equal(partial.complete, false); assert.equal(partial.rows.length, 0)
  assert.doesNotMatch(JSON.stringify([data, partial]), /private-/)
})

test('Azure editor requests ignore source overrides and only return aggregate counts', async () => {
  const { NextRequest } = require('next/server'), requests = []
  const source = { id: 'saved-azure', platform: 'vbazure', hasCredentials: true }
  const route = load('app/api/labs/azure/route.ts', {
    '@/lib/data-sources/model': require('../lib/data-sources/model.ts'),
    '@/lib/labs/azure-data': require('../lib/labs/azure-data.ts'),
    '@/lib/labs/model': model,
    '@/lib/server/kiosk-http': { json: (body, status = 200) => Response.json(body, { status }) },
    '@/lib/server/config-store': { configStore: { getAll: () => [source] } },
    '@/lib/server/vbazure': { azureClient: async id => { requests.push(id); return { id } } },
    '@/lib/vbazure/service': { getAzureInventory: async () => azureInventory },
  })
  const get = (key, cookie = '') => route.GET(new NextRequest('https://editor.invalid/api/labs/azure?source=' + key + '&sourceId=ignored', { headers: { cookie } }))
  assert.equal((await get('m365Jobs')).status, 400)
  assert.equal((await get('azureObjects', 'veeam_vbazure_disconnected=1')).status, 400)
  const result = await get('azureObjects')
  assert.equal(result.status, 200)
  const data = await result.json()
  assert.equal(data.rows[0].workloads, 2)
  assert.doesNotMatch(JSON.stringify(data), /private-|saved-azure|ignored/)
  assert.deepEqual(requests, [source.id])
})

test('Azure-only and mixed kiosks need explicit opt-in, pin each account and coalesce guest reads', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'azure-board-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const store = load('lib/server/kiosk-shares.ts', {}, { process: { ...process, cwd: () => root } })
  let azure = { id: 'azure-id', name: 'Appliance', platform: 'vbazure', protocol: 'https', host: 'private-host', port: 443, username: 'operator', password: 'private-auth', hasCredentials: true }
  const tenant = { ...azure, id: 'tenant-id', platform: 'vb365', port: 4443 }
  const config = { configStore: { getAll: () => [azure, tenant], getById: id => id === azure.id ? azure : id === tenant.id ? tenant : null } }
  const http = load('lib/server/kiosk-http.ts', { './config-store': config, './kiosk-shares': store }, { process: { ...process, env: { KIOSK_PUBLIC_ORIGIN: 'https://guest.invalid' } } })
  const { NextRequest } = require('next/server')
  const request = new NextRequest('https://editor.invalid/api/labs/shares', { headers: { host: 'editor.invalid', cookie: 'veeam_vbazure_source_id=azure-id' } })
  const primary = http.managedSource(request)
  assert.equal(primary.id, azure.id)
  assert.deepEqual(plain(http.azureSourceInfo(request)), { id: azure.id, name: azure.name })
  const widgets = [{ ...fixture('azureLicenses', 'table'), columns: ['consumed'] }, { ...fixture('azureObjects', 'table'), id: 'two' }]
  const input = store.publishSchema.parse({ board: { ...model.emptyBoard(), widgets }, theme: {}, mode: 'dark', access: 'public', azureSourceId: azure.id })
  assert.throws(() => http.publicationSources(request, primary, { ...input, azureSourceId: undefined }), { status: 400 })
  assert.throws(() => http.publicationSources(request, primary, { ...input, azureSourceId: 'wrong-source' }), { status: 400 })
  const bindings = http.publicationSources(request, primary, input)
  const owner = store.opaqueToken()
  await assert.rejects(store.publishShare(owner, bindings, { ...input, azureSourceId: undefined }), { status: 400 })
  const record = await store.publishShare(owner, bindings, input)
  assert.equal(record.sourcePlatform, 'vbazure')
  const mixed = { ...input, m365SourceId: tenant.id, board: { ...input.board, widgets: [...widgets, { ...fixture('m365Jobs'), id: 'three' }] } }
  request.cookies.set('veeam_vb365_source_id', tenant.id)
  const secondary = http.publicationSources(request, http.managedSource(request), mixed)
  const shared = await store.publishShare(owner, secondary, mixed)
  assert.equal(shared.sourcePlatform, 'vb365')
  assert.equal(shared.azure.binding, store.sourceBinding(azure))
  let reads = 0
  const reader = load('lib/server/kiosk-reader.ts', {
    './config-store': config, './kiosk-shares': store, './forecast-cache': {}, './capacity-collector': {}, './token-manager': {},
    './vbazure': { azureClient: async id => { assert.equal(id, azure.id); return { id } } },
    '../vbazure/service': { getAzureInventory: async client => { assert.equal(client.id, azure.id); reads++; return azureInventory } },
  })
  reader.shareSource(shared)
  assert.throws(() => reader.shareSource({ ...shared, azure: undefined }), { status: 503 })
  const result = await reader.readPublicKiosk(record)
  assert.deepEqual(plain(result.widgets[0].presentation.rows), [{ consumed: 3 }])
  assert.equal(result.widgets[1].presentation.rows[0].workloads, 2)
  assert.doesNotMatch(JSON.stringify(result), /private-|azure-id|tenant-id/)
  await reader.readPublicKiosk(record)
  assert.equal(reads, 1)
  azure = { ...azure, username: 'replacement' }
  assert.throws(() => reader.readPublicKiosk(record), { status: 503 })
  assert.throws(() => reader.shareSource(shared), { status: 503 })
})

test('publishing Microsoft 365 widgets requires an explicit match with the active saved connection', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm365-board-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const store = load('lib/server/kiosk-shares.ts', {}, { process: { ...process, cwd: () => root } })
  const primary = { id: 'board-source', platform: 'vbr', protocol: 'https', host: 'primary.invalid', port: 9419, username: 'owner' }
  const source = { ...primary, platform: 'vb365', id: 'chosen-m365', host: 'tenant.invalid', port: 4443, name: 'Test tenant', hasCredentials: true }
  const http = load('lib/server/kiosk-http.ts', { './config-store': { configStore: { getById: id => id === source.id ? source : null } } })
  const request = value => ({ cookies: { get: name => name === 'veeam_vb365_source_id' && value ? { value } : undefined } })
  const input = { board: { ...model.emptyBoard(), widgets: [fixture('m365Jobs')] }, theme: {}, mode: 'dark', access: 'public' }
  assert.deepEqual(plain(http.m365SourceInfo(request(source.id))), { id: source.id, name: source.name })
  assert.equal(http.m365SourceInfo(request()), null)
  assert.throws(() => http.publicationSources(request(source.id), primary, input), { status: 400 })
  const approved = { ...input, m365SourceId: source.id }
  assert.throws(() => http.publicationSources(request('other'), primary, approved), { status: 400 })
  const owner = store.opaqueToken(), bindings = http.publicationSources(request(source.id), primary, approved)
  await assert.rejects(() => store.publishShare(owner, bindings, input), { status: 400 })
  const saved = await store.publishShare(owner, bindings, approved)
  assert.equal(saved.sourceId, primary.id); assert.deepEqual(plain(saved.m365), { id: source.id, binding: store.sourceBinding(source) })
  const vbrOnly = { ...input, board: { ...input.board, widgets: [fixture('jobs')] } }
  const updated = await store.publishShare(owner, bindings, vbrOnly, saved.id)
  assert.equal(updated.m365, undefined); assert.equal(updated.id, saved.id)
})

test('shared Microsoft 365 reads use the bound account and recheck the binding on cache hits', async () => {
  const store = require('../lib/server/kiosk-shares.ts')
  const primary = { id: 'primary-id', protocol: 'https', host: 'primary.invalid', port: 9419, username: 'reader', password: 'private-auth', platform: 'vbr' }
  let selected = { ...primary, id: 'selected-id', platform: 'vb365', host: 'tenant.invalid', port: 4443 }
  const calls = []
  const h = load('lib/server/kiosk-reader.ts', {
    './forecast-cache': {}, './capacity-collector': {},
    './config-store': { configStore: { getById: id => id === primary.id ? primary : id === selected.id ? selected : null } },
    './token-manager': { tokenManager: { getToken: async id => { assert.equal(id, selected.id); return 'private-token' } } },
  }, { fetch: async (url, options) => {
    calls.push(url.href); assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer private-token')
    assert.equal(url.href, 'https://tenant.invalid:4443/v8/License')
    return { ok: true, json: async () => ({ usedNumber: 3, totalNumber: 10, licensedTo: 'private-owner', email: 'private-email' }) }
  } })
  const widget = { ...fixture('m365Licenses', 'table'), columns: ['consumed'] }
  const record = { id: 'b'.repeat(43), revision: 'v1', sourceId: primary.id, sourceBinding: store.sourceBinding(primary),
    m365: { id: selected.id, binding: store.sourceBinding(selected) }, theme: {}, mode: 'dark', board: { ...model.emptyBoard(), widgets: [widget] } }
  const result = await h.readPublicKiosk(record)
  assert.deepEqual(plain(result.widgets[0].presentation.rows), [{ consumed: 3 }])
  for (const secret of ['private-', 'tenant.invalid', 'selected-id', 'primary-id']) assert.ok(!JSON.stringify(result).includes(secret))
  await h.readPublicKiosk(record); assert.equal(calls.length, 1)
  assert.throws(() => h.readPublicKiosk({ ...record, m365: undefined }), { status: 503 })
  selected = { ...selected, username: 'replacement' }
  assert.throws(() => h.readPublicKiosk(record), { status: 503 }); assert.equal(calls.length, 1)
})

test('a VB365-only workspace publishes, refreshes and revokes a kiosk against its confirmed account', async t => {
  const { NextRequest } = require('next/server')
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vb365-only-kiosk-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const store = load('lib/server/kiosk-shares.ts', {}, { process: { ...process, cwd: () => root } })
  const saved = { id: 'selected-vb365', platform: 'vb365', name: 'Primary tenant', host: 'tenant.invalid', protocol: 'https', port: 4443, username: 'reader', password: 'private-value', hasCredentials: true }
  let active = saved
  const config = { configStore: { getAll: () => [saved], getById: id => id === saved.id ? active : null } }
  const http = load('lib/server/kiosk-http.ts', { './config-store': config, './kiosk-shares': store }, { process: { ...process, env: { KIOSK_PUBLIC_ORIGIN: 'https://guest.invalid' } } })
  const deps = { '@/lib/server/kiosk-http': http, '@/lib/server/kiosk-shares': store }
  const collection = load('app/api/labs/shares/route.ts', deps), single = load('app/api/labs/shares/[id]/route.ts', deps)
  const request = (method, input, owner, source = saved.id) => new NextRequest('https://editor.invalid/api/labs/shares', {
    method, headers: { origin: 'https://editor.invalid', host: 'editor.invalid', 'content-type': 'application/json',
      cookie: `veeam_vb365_source_id=${source}${owner ? '; kiosk-share-owner=' + owner : ''}` },
    ...(input ? { body: JSON.stringify(input) } : {}),
  })
  const widget = { ...fixture('m365Licenses', 'table'), columns: ['consumed'] }
  const board = { ...model.emptyBoard(), widgets: [widget] }
  const input = { board, theme: {}, mode: 'dark', access: 'public', m365SourceId: saved.id }
  assert.equal((await collection.POST(request('POST', input, null, ''))).status, 400)
  assert.equal((await collection.POST(request('POST', { ...input, m365SourceId: 'different-account' }))).status, 400)
  for (const widgets of [[fixture('jobs')], [widget, { ...fixture('jobs'), id: 'vbr-job' }]]) {
    assert.equal((await collection.POST(request('POST', { ...input, board: { ...board, widgets } }))).status, 400)
  }
  const created = await collection.POST(request('POST', input))
  assert.equal(created.status, 201)
  const owner = created.cookies.get(http.OWNER_COOKIE).value, { share } = await created.json()
  const context = { params: Promise.resolve({ id: share.id }) }
  const record = await store.readShare(share.id)
  assert.equal(record.sourceId, saved.id)
  assert.equal(record.sourceBinding, store.sourceBinding(saved))
  assert.equal(record.sourcePlatform, 'vb365')
  const listing = await (await collection.GET(request('GET', null, owner))).json()
  assert.deepEqual(listing.shares.map(s => s.id), [share.id])
  assert.deepEqual(listing.m365Source, { id: saved.id, name: saved.name })
  assert.equal((await single.PUT(request('PUT', input, owner), context)).status, 200)
  let reads = 0
  const reader = load('lib/server/kiosk-reader.ts', {
    './config-store': config, './kiosk-shares': store, './forecast-cache': {}, './capacity-collector': {},
    './token-manager': { tokenManager: { getToken: async id => { assert.equal(id, saved.id); return 'fixture-token' } } },
  }, { fetch: async (url, options) => {
    assert.equal(url.href, 'https://tenant.invalid:4443/v8/License')
    assert.equal(options.method, 'GET')
    assert.equal(options.headers.Authorization, 'Bearer fixture-token')
    reads++
    return { ok: true, json: async () => ({ totalNumber: 10, usedNumber: 3, licensedTo: 'private-owner' }) }
  } })
  const result = await reader.readPublicKiosk(record)
  assert.deepEqual(plain(result.widgets[0].presentation.rows), [{ consumed: 3 }])
  for (const secret of [saved.id, saved.host, saved.password, 'private-owner', 'fixture-token']) assert.ok(!JSON.stringify(result).includes(secret))
  assert.throws(() => reader.readPublicKiosk({ ...record, board: { ...board, widgets: [fixture('jobs')] } }), { status: 503 })
  active = { ...saved, username: 'another-principal' }
  assert.throws(() => reader.readPublicKiosk(record), { status: 503 })
  assert.equal(reads, 1)
  assert.equal((await single.DELETE(request('DELETE', null, owner), context)).status, 200)
  assert.equal(await store.readShare(record.id), null)
})

test('the builder reads only an aggregate for an explicitly active Microsoft 365 source', async () => {
  const { NextRequest } = require('next/server'), requested = []
  const h = load('app/api/labs/m365/route.ts', {
    '@/lib/labs/model': model, '@/lib/labs/m365-data': require('../lib/labs/m365-data.ts'),
    '@/lib/server/kiosk-http': { json: (value, status) => ({ value, status }) },
    '@/lib/server/vbm-read': { withVbmRead: (_req, run) => run(async path => { requested.push(path); return { totalNumber: 50, usedNumber: 0, licensedTo: 'private-owner' } }) },
  })
  const request = (source, cookie = '') => new NextRequest('https://fixture.invalid/api/labs/m365?source=' + source, { headers: { cookie } })
  assert.equal(h.GET(request('m365Licenses')).status, 400)
  assert.equal(h.GET(request('unknown', 'veeam_vb365_source_id=selected')).status, 400)
  assert.deepEqual(requested, [])
  const data = await h.GET(request('m365Licenses', 'veeam_vb365_source_id=selected'))
  assert.deepEqual(requested, ['/v8/License']); assert.equal(data.rows[0].consumed, 0); assert.ok(!JSON.stringify(data).includes('private-owner'))
})
