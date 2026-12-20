// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)
const { historySeries, historyFacets, costChange, costMix, historyCsv } = require('../lib/vbazure/cost-explorer.ts')

const { atlasScope, matchingPredictions, costAtlasHref, chartWindow } = require('../lib/vbazure/cost-atlas.ts')
const { costSummary } = require('../lib/vbazure/costs.ts')

const filters = { currency: 'USD', search: '', regions: [], policies: [] }
const row = (total, policyId = 'a', region = 'UK West', currency = 'USD') => ({
  total, policyId, policyName: 'Job ' + policyId, region, currency, objectCount: 1, costs: { snapshotCost: total },
})
const day = (date, rows, complete = true) => ({ date, capturedAt: date + 'T18:30:00Z', rows, complete, unpricedPolicies: complete ? 0 : 1 })
const history = (...snapshots) => ({ asOf: '2026-03-02T23:59:00Z', days: 7, snapshots })

test('daily estimates preserve UTC gaps, partial pricing and first complete baseline across month boundaries', () => {
  const series = historySeries(history(
    day('2026-02-24', [row(12)], false), day('2026-02-25', [row(20)]),
    day('2026-03-01', [row(25)]), day('2026-03-02', [row(1)], false),
  ), filters, 'region')
  assert.deepEqual(series.days.map(item => item.total), [12, 20, null, null, null, 25, 1])
  assert.equal(series.missing, 3)
  assert.equal(series.partial, 2)
  assert.equal(series.baseline.date, '2026-02-25')
  assert.equal(costChange(series.latest, series.baseline), undefined)
  assert.deepEqual(costChange(series.days[5], series.baseline), { delta: 5, ratio: 0.25 })
  assert.equal(costChange(series.baseline, series.baseline), undefined)
})

test('single snapshot and zero estimates never fabricate history or divide by zero', () => {
  const one = historySeries(history(day('2026-03-02', [row(0)])), filters, 'region')
  assert.equal(one.latest.total, 0)
  assert.equal(one.available.length, 1)
  assert.equal(costChange(one.latest, one.baseline), undefined)
  const two = historySeries(history(day('2026-03-01', [row(0)]), day('2026-03-02', [row(10)])), filters, 'region')
  assert.deepEqual(costChange(two.latest, two.baseline), { delta: 10, ratio: null })
  assert.equal(historySeries(history(), filters, 'policy').latest, undefined)
})

test('currency, multiselect filters and search scope every date and preserve unknown component prices', () => {
  const data = history(
    day('2026-03-01', [row(8, 'eur', 'Paris', 'EUR')]),
    day('2026-03-02', [row(10), row(5, 'b'), { ...row(20, 'a', 'West US'), costs: { snapshotCost: null } },
      row(80, 'b', 'Germany'), row(120, 'c'), row(1000, 'eur', 'Paris', 'EUR')]),
  )
  const options = historyFacets(data, 'USD')
  assert.deepEqual(options.currencies, ['EUR', 'USD'])
  assert.equal(options.policies.length, 3)
  assert.equal(options.regions.length, 3)
  const scope = { ...filters, regions: ['West US', 'UK West'], policies: ['a', 'b'], search: 'wEsT' }
  const result = historySeries(data, scope, 'policy')
  assert.equal(result.days[5].state, 'unmatched')
  assert.equal(result.days[5].total, null)
  assert.equal(result.latest.total, 35)
  assert.deepEqual(result.values[6], [30, 5])
  assert.equal(costMix(result.latest).snapshotCost, null)
  assert.deepEqual(historySeries(data, scope, 'region').values[6], [20, 15])
})

test('top groups and the residual add up on every day, even when the leading region changes', () => {
  const regions = Array.from({ length: 8 }, (_, i) => row(i + 1, 'a', String(i)))
  const series = historySeries(history(day('2026-03-01', regions), day('2026-03-02', [row(30, 'a', '0')])), filters, 'region')
  assert.equal(series.labels[0], '0')
  assert.equal(series.labels.at(-1), 'Other regions')
  assert.equal(series.labels.length, 6)
  assert.equal(series.values[5].reduce((sum, amount) => sum + amount), 36)
  assert.equal(series.values[6][0], 30)
})

test('export retains blank days, guards spreadsheet formulas and keeps object-level estimates scoped', () => {
  const series = historySeries(history(day('2026-03-02', [{ ...row(9), policyName: '=1+2' }, row(45, 'x', 'Other')])),
    { ...filters, policies: ['a'] }, 'policy')
  const csv = historyCsv(series.days, 'USD')
  assert.equal(csv.split('\r\n').length, 8)
  assert.match(csv, /"missing"/)
  assert.match(csv, /"'=1\+2"/)
  assert.doesNotMatch(csv, /Other|45/)
})

test('Cost Atlas preserves regional bookmarks and repeated filters for current and historical policies', () => {
  const url = new URL(costAtlasHref({
    region: ['UK West', 'Asia & Pacific'], currency: 'USD', policy: ['retired', 'live'], ignored: undefined,
  }), 'https://example.test')
  assert.equal(url.pathname, '/vbazure/cost-atlas')
  assert.equal(url.searchParams.has('ignored'), false)
  const data = history(day('2026-03-02', [row(15, 'retired'), row(2, 'other', 'Paris', 'EUR')]))
  const live = [{ id: 'live', name: 'Current', currency: 'USD', rows: [{ region: 'Asia & Pacific', total: 20, costs: {} }] }]
  const scope = atlasScope(live, data, url.searchParams)
  assert.deepEqual(scope.currencies, ['EUR', 'USD'])
  assert.deepEqual(scope.regions.map(option => option.value), ['Asia & Pacific', 'UK West'])
  assert.deepEqual(scope.policies.map(option => option.value), ['live', 'retired'])
  assert.deepEqual(scope.filters.regions, ['UK West', 'Asia & Pacific'])
  assert.deepEqual(scope.filters.policies, ['retired', 'live'])
  assert.equal(costSummary(live, scope.filters).total, 20)
  assert.equal(historySeries(data, scope.filters, 'region').latest.total, 15)
  assert.equal(atlasScope([], data, new URLSearchParams()).filters.currency, 'USD')
})

test('Cost Atlas scopes both sections to policy and region matches, leaving individual object search in the live table', () => {
  const data = history(day('2026-03-02', [row(10), row(20, 'a', 'West US')]))
  const live = [{ id: 'a', name: 'Job a', currency: 'USD', rows: [
    { name: 'US-VM', region: 'UK West', total: 10, costs: {} }, { name: 'Server', region: 'West US', total: 20, costs: {} },
  ] }]
  for (const [search, expected] of [['us', 20], ['job A', 30], ['server', null]]) {
    assert.equal(costSummary(matchingPredictions(live, search), filters).total, expected)
    assert.equal(historySeries(data, { ...filters, search }, 'region').latest?.total ?? null, expected)
  }
})

test('Cost Atlas begins at the first capture while preserving genuine gaps, a full export and chart alignment', () => {
  const data = history(day('2026-02-28', [row(2)], false), day('2026-03-02', [row(3)]))
  const raw = historySeries(data, filters, 'region')
  const chart = chartWindow(raw)
  assert.deepEqual(chart.days.map(it => it.state), ['partial', 'missing', 'complete'])
  assert.equal(chart.missing, 1)
  assert.equal(chart.days.indexOf(chart.latest), 2)
  assert.deepEqual(chart.values, [[2], [null], [3]])
  assert.equal(raw.days.length, 7)
  assert.equal(chartWindow(historySeries(history(), filters, 'policy')).days.length, 0)
})
