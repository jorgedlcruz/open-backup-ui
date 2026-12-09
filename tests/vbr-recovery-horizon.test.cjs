// Open Backup UI v1.5.0
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename)
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadVbrRecoveryHorizon } = require('../lib/overview/vbr-recovery-horizon.ts')
const { includePinnedPoint } = require('../lib/restore-points/pinned.ts')
const { TopologyRequestError } = require('../lib/topology/load.ts')
const id = n => '553e8a9a-1eb3-41cf-b58c-' + String(n).padStart(12, '0')
const through = '2026-11-28T23:59:59.999Z'
const object = (n, backup) => ({ id: id(n), backupId: id(backup), name: 'Shared VM name', type: 'VM',
  platformName: 'VMware', restorePointsCount: 42 })
const point = (n, backup, at) => ({ id: id(n), backupId: id(backup), creationTime: at })
const snapshot = data => ({ data, backups: { data: [] }, latest: {}, objectsComplete: true })
const signal = new AbortController().signal
const lookup = (inventory, read) => loadVbrRecoveryHorizon(inventory, through, read, signal, signal)

test('VBR chooses across copies, keeps namesakes separate, includes the last instant and links all three source IDs', async () => {
  const requests = []
  const inventory = snapshot([object(1, 10), object(1, 11), object(2, 10)])
  const value = await lookup(inventory, async path => {
    const url = new URL(path, 'https://vbr.invalid')
    requests.push(url.pathname)
    assert.equal(url.searchParams.get('createdBeforeFilter'), '2026-11-29T00:00:00.000Z')
    assert.equal(url.searchParams.get('orderColumn'), 'CreationTime')
    assert.equal(url.searchParams.get('orderAsc'), 'false')
    assert.equal(url.searchParams.get('backupIdFilter'), null)
    if (url.pathname.includes(id(1))) return { data: [point(50, 11, '2026-11-29T00:59:59.999+01:00'), point(49, 10, '2026-11-28T08:00:00Z')],
      pagination: { skip: 0, count: 2, total: 8000 } }
    return { data: [], pagination: { total: 0, count: 0, skip: 0 } }
  })
  assert.equal(requests.length, 2)
  assert.deepEqual(value.rows.map(r => [r.status, r.category]), [['found', 'vbr-vms'], ['none', 'vbr-vms']])
  const target = new URL(value.rows[0].point.href, 'https://app.invalid')
  assert.equal(target.pathname, '/vbr/protected-data/restore-points')
  assert.equal(target.searchParams.get('objectId'), id(1))
  assert.equal(target.searchParams.get('backupId'), id(11))
  assert.equal(target.searchParams.get('pointId'), id(50))
  assert.equal(value.complete, true)
})

test('truncated, misplaced, invalid and unordered first pages never claim a closest restore point', async () => {
  const old = point(5, 7, '2026-11-27T01:02:03Z'), newer = point(6, 8, '2026-11-27T05:02:03Z')
  const cases = [{ data: [], pagination: { total: 5 } }, { data: [old], pagination: { skip: 2 } },
    { data: [old], pagination: { count: 2 } }, { data: [old, newer] }, { data: [{ ...old, id: 'invalid' }] },
    { data: [{ ...old, creationTime: '2026-11-28T15:30:00' }] }, { data: [point(5, 7, '2026-11-29T00:00:00Z')] }]
  for (const response of cases) {
    const result = await lookup(snapshot([object(1, 7)]), async () => response)
    assert.equal(result.rows[0].status, 'unknown')
    assert.equal(result.rows[0].point, undefined)
    assert.equal(result.complete, false)
  }
  const missing = await lookup({ ...snapshot([object(1, 7)]), objectsComplete: false }, async () => { throw Error('Temporary failure') })
  assert.deepEqual(missing.warnings, ['horizon.vbr.inventoryPartial', 'horizon.vbr.pointsUnknown'])
  await assert.rejects(lookup(snapshot([object(1, 7)]), async () => { throw new TopologyRequestError('Expired', 401) }), /Expired/)
})

test('a deep link beyond the grid cap requires exact membership of the point in both the workload and backup', async () => {
  const pinned = point(10000, 5, '2026-01-02T01:02:03.123456Z')
  const page = { data: Array.from({ length: 5000 }, (_, i) => point(i, 5, '2026-11-27T00:00:00Z')), available: true, complete: false }
  const inspect = async (members, cached = page) => includePinnedPoint(cached, async path => {
    if (path === '/api/v1/restorePoints/' + pinned.id) return pinned
    const url = new URL(path, 'https://vbr.invalid')
    assert.equal(url.pathname, '/api/v1/backupObjects/' + id(44) + '/restorePoints')
    assert.equal(url.searchParams.get('backupIdFilter'), id(5))
    assert.equal(url.searchParams.get('createdBeforeFilter'), '2026-01-02T01:02:03.124Z')
    return { data: members, pagination: { total: members.length } }
  }, id(44), id(5), pinned.id)
  const exact = await inspect([pinned])
  assert.equal(exact.data.length, 5000)
  assert.equal(exact.data[0].id, pinned.id)
  assert.equal(exact.complete, false)
  assert.equal(await inspect([{ ...pinned, backupId: id(9) }]), page)
  assert.equal(await inspect([]), page)
  const complete = { ...page, complete: true }
  assert.equal(await inspect([pinned], complete), complete)
})
