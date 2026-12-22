// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)

const { azureLensPreviews } = require('../lib/vbazure/lens-previews.ts')
const { regionAnchor } = require('../lib/vbazure/cost-regions.ts')
const asOf = '2027-01-01T00:00:00.000Z'
const stamp = { asOf, partial:false }
const inventory = { asOf, objects:[], sessions:[], warnings:[], overview:{} }
const zero = [0, 0, 0, 0, 0]
const point = {
  id:'12345678-1234-4321-8123-123456789abc', source:'virtualMachines', status:'retained',
  kind:'Backup', at:'2026-12-31T00:00:00.000Z', corrupted:false,
}
function object(latest, pointsComplete = true, corrupted = 0) {
  return {
    id:'private-object-id', name:'private-VM', pointsComplete, points:latest ? [latest] : [],
    retained:{ latest, count:latest ? 1 : 0, corrupted },
  }
}

test('Missing snapshots have no previews and measured zero activity stays zero', () => {
  assert.deepEqual(azureLensPreviews({}), {})
  assert.deepEqual(azureLensPreviews({ inventory }), {
    overview:{ ...stamp, sessions:0, days:Array(7).fill(zero) },
    atlas:{ ...stamp, objects:0, rows:[] },
    readiness:{ ...stamp, ready:0, stale:0, missing:0, review:0 },
  })
})

test('Overview and Object Atlas shift together over UTC midnight and the year boundary', () => {
  const start = '2026-12-25T23:59:59.999Z'
  const sessions = [
    { at:start, status:'other' }, { at:'2026-12-26T00:00:00.000Z', status:'success' },
    { at:'2026-12-31T23:59:59.999Z', status:'warning' }, { at:asOf, status:'failed' },
    { at:asOf, status:'running' }, { at:asOf, status:'other' },
  ]
  const objects = [{ ...object(point), points:[{ ...point, at:start }, point] }]
  const before = azureLensPreviews({ inventory:{ ...inventory, objects, sessions, asOf:'2026-12-31T23:59:59.999Z' } })
  assert.deepEqual(before.overview.days, [[0,0,0,0,1], [1,0,0,0,0], zero, zero, zero, zero, [0,1,0,0,0]])
  assert.deepEqual(before.atlas.rows[0], ['retained', 'empty', 'empty', 'empty', 'empty', 'empty', 'retained'])
  const after = azureLensPreviews({ inventory:{ ...inventory, objects, sessions } })
  assert.deepEqual(after.overview, { ...stamp, sessions:5, days:[[1,0,0,0,0], zero, zero, zero, zero, [0,1,0,0,0], [0,0,1,1,1]] })
  assert.deepEqual(after.atlas.rows[0], ['empty', 'empty', 'empty', 'empty', 'empty', 'retained', 'empty'])
})

test('Atlas distinguishes incomplete histories and failed points while readiness covers every object', () => {
  const objects = [
    { ...object(point), points:[point, { ...point, status:'failed' }] },
    object(point, false), object(), object(undefined, true, 1),
    object({ ...point, at:'2026-12-30T23:59:59.999Z' }),
    object({ ...point, kind:'Archive', tier:'Archive' }),
  ]
  const preview = azureLensPreviews({ inventory:{ ...inventory, objects, warnings:['private-inventory-warning'] } })
  assert.deepEqual(preview.atlas, { asOf, partial:true, objects:6, rows:[
    ['empty', 'empty', 'empty', 'empty', 'empty', 'failed', 'empty'],
    ['unknown', 'unknown', 'unknown', 'unknown', 'unknown', 'retained', 'unknown'],
    Array(7).fill('empty'),
  ] })
  assert.deepEqual(preview.readiness, { asOf, partial:true, ready:1, stale:1, missing:2, review:2 })
  assert.doesNotMatch(JSON.stringify(preview), /private-|12345678-1234/)
})

test('SLA counts only met and missed periods across schedules, without exposing policy or resource details', () => {
  const schedule = (...statuses) => ({ name:'private-policy', instances:[{ name:'private-VM' }], periods:statuses.map(status => ({ status })) })
  const sla = {
    asOf, warnings:['private-warning'], dates:['2026-12-29', '2026-12-30', '2026-12-31'],
    schedules:[schedule('MetSla', 'MissedSla', 'NotExecuted'), schedule('Unknown', 'Removed', 'MetSla')],
  }
  assert.deepEqual(azureLensPreviews({ sla }), { sla:{ asOf, partial:true, met:2, missed:1, days:3 } })
})

test('Cost Atlas keeps the first priced currency isolated and preserves zero versus unknown estimates', () => {
  const estimate = (currency, region, total) => ({
    id:'private-policy', currency, enabled:true, rows:[{ id:'private-VM', name:'private-name', region, total, costs:{} }],
  })
  const preview = (...estimates) => azureLensPreviews({ costs:{ asOf, data:{ estimates, warnings:[] } } })
  const unknown = estimate('EUR', 'West Europe', null)
  assert.deepEqual(preview(unknown), {})
  assert.deepEqual(preview(estimate('GBP', 'UK West', 0)), {
    costs:{ ...stamp, currency:'GBP', total:0, points:[{ ...regionAnchor('UK West'), total:0 }] },
  })
  assert.deepEqual(preview(unknown, estimate('GBP', 'UK West', 12), estimate('USD', 'West US', 99), estimate('GBP', 'UK West', 3)), {
    costs:{ asOf, partial:true, currency:'GBP', total:15, points:[{ ...regionAnchor('UK West'), total:15 }] },
  })
})

test('Worker Insights prefers the worker report and never counts an incomplete inventory as a real total', () => {
  const fallback = { total:4, running:0, used:2, deployed:3 }
  const base = { ...inventory, overview:{ workers:fallback } }
  assert.deepEqual(azureLensPreviews({ inventory:base }).workers, { ...stamp, ...fallback })
  const reportTime = '2027-01-01T00:01:00.000Z'
  const statistics = { running:1, used:0, deployed:2 }
  const preview = complete => azureLensPreviews({ inventory:base, workers:{ asOf:reportTime, data:{
    complete:{ workers:complete }, workers:[{ host:'private-host' }, { host:'private-worker' }], statistics, warnings:[],
  } } }).workers
  assert.deepEqual(preview(true), { asOf:reportTime, partial:false, total:2, ...statistics })
  assert.deepEqual(preview(false), { asOf:reportTime, partial:true, total:undefined, ...statistics })
})
