// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)

const { queryAzureSpend, comparePortfolio, compareAzureSpend } = require('../lib/vbazure/cost-variance.ts')
const id = '6d7a4a1c-f9d7-4ac3-a31d-bd46e5b45a12'
const now = new Date('2024-02-29T02:12:32Z')
const columns = ['Currency', 'UsageDate', 'PreTaxCost'].map(name => ({ name }))
const sample = (date, ...rows) => ({ date, complete: true, unpricedPolicies: 0, rows })
const price = (total, currency = 'USD') => ({ total, currency })
const charge = (date, actual, currency = 'USD') => ({ date, currency, actual })
const bill = (...days) => ({ days, from: '2024-02-01', to: '2024-02-29', resourceGroups: ['Vault'] })

test('Cost Management receives a fixed subscription query with optional backup groups and a daily pretax sum', async () => {
  const groups = ['Vault', 'Vault_2']
  const result = await queryAzureSpend(id, groups, async (path, body) => {
    assert.equal(path, '/subscriptions/' + id + '/providers/Microsoft.CostManagement/query?api-version=2025-03-01')
    assert.deepEqual(body, {
      type: 'ActualCost', timeframe: 'MonthToDate',
      dataset: {
        granularity: 'Daily', aggregation: { totalCost: { name: 'PreTaxCost', function: 'Sum' } },
        filter: { dimensions: { name: 'ResourceGroup', operator: 'In', values: groups } },
      },
    })
    return { properties: {
      nextLink: null, columns: [...columns, { name: 'ResourceGroup' }],
      rows: [['USD', '20240229', 2, 'vault'], ['usd', 20240201, 7, 'vault'], ['USD', 20240201, -2, 'VAULT_2']],
    } }
  }, now)
  assert.deepEqual(result, { ...bill(charge('2024-02-01', 5), charge('2024-02-29', 2)), resourceGroups: groups })
})

test('No observations are unknown, while a reported zero is still an observed cost', async () => {
  const empty = await queryAzureSpend(id, [], async (_, body) => {
    assert.equal('filter' in body.dataset, false)
    return { properties: { columns: [], rows: [] } }
  }, now)
  assert.equal(compareAzureSpend(empty, [], 'USD').total, null)
  assert.equal(comparePortfolio([], [], 'USD', true).reason, 'empty')
  const zero = await queryAzureSpend(id, [], async () => ({ properties: { columns, rows: [['USD', 20240201, 0]] } }), now)
  const result = compareAzureSpend(zero, [sample('2024-02-01', price(29))], 'USD')
  assert.equal(result.total, 0)
  assert.equal(result.reason, 'subscription')
  assert.equal(result.delta, null)
})

test('Unsafe scopes fail before I/O. Invalid dates, malformed amounts, partial and unexpected scope results fail closed', async () => {
  let calls = 0
  const run = async () => { calls++; return {} }
  await assert.rejects(queryAzureSpend(id + '/extra', ['vault'], run, now))
  await assert.rejects(queryAzureSpend(id, [''], run, now))
  await assert.rejects(queryAzureSpend(id, ['bad/group'], run, now))
  assert.equal(calls, 0)
  const valid = ['USD', 20240201, 1]
  for (const variant of [
    { nextLink: 'https://example.test' }, { partial: true }, { error: {} },
    { rows: null }, { columns: columns.map(() => ({ name: 'Currency' })) },
    { columns: [...columns, { name: 'ResourceGroup' }], rows: [[...valid, 'Other']] },
    ...[null, ['USD', 20240220], ['USD', 20240220, NaN], ['USD', 20240220, null],
      ['USD', 20240220, '10.00'], ['', 20240220, 0], ['EUR', 20240230, 2], ['EUR', 20240301, 2],
      ['USD', 20240131, 2], ['USD', 20240201.5, 1]].map(row => ({ rows: [valid, row] })),
  ]) {
    await assert.rejects(queryAzureSpend(id, ['Vault'], async () =>
      ({ properties: { columns, rows: [valid], ...variant } }), now), /incomplete cost data/)
  }
})

test('Portfolio totals include all reported dates. Variance uses only overlapping, closed UTC days with complete forecasts', () => {
  const a = bill(charge('2024-02-01', 2), charge('2024-02-03', 10), charge('2024-02-04', 1),
    charge('2024-02-06', 5), charge('2024-02-29', 7))
  const b = bill(charge('2024-02-01', 3), charge('2024-02-02', 6), charge('2024-02-04', 2),
    charge('2024-02-06', 8), charge('2024-02-29', 5))
  const history = [sample('2024-02-01', price(29), price(58)), sample('2024-02-02', price(999)),
    sample('2024-02-03', price(100)), sample('2024-02-04', price(58)),
    { ...sample('2024-02-06', price(100)), complete: false }, sample('2024-02-29', price(1000))]
  assert.deepEqual(comparePortfolio([a, b], history, 'USD', true), {
    currency: 'USD', total: 49, reportedDays: 6, latest: '2024-02-29', reason: null,
    matchedDays: 2, actual: 8, estimate: 5, delta: 3, ratio: 0.6,
  })
})

test('Mixed currencies, missing subscriptions, whole subscriptions and unconfirmed scopes prevent a misleading comparison', () => {
  const usd = bill(charge('2024-02-02', 3)), eur = bill(charge('2024-02-02', 9, 'EUR'))
  const valid = sample('2024-02-02', price(29))
  for (const [spends, forecast, confirmed, reason] of [
    [[usd], valid, false, 'unconfirmed'], [[usd, { ...usd, resourceGroups: [] }], valid, true, 'subscription'],
    [[usd, bill()], valid, true, 'partial'], [[usd, { ...usd, to: '2024-02-16' }], valid, true, 'partial'],
    [[usd, eur], valid, true, 'currency'], [[usd], sample(valid.date, price(29), price(30, 'EUR')), true, 'currency'],
    [[usd], sample(valid.date, price(29, 'EUR')), true, 'currency'], [[usd], sample(valid.date, price(null)), true, 'no-overlap'],
    [[usd], { ...valid, unpricedPolicies: 1 }, true, 'no-overlap'], [[usd], sample('2024-02-01', price(29)), true, 'no-overlap'],
  ]) {
    const result = comparePortfolio(spends, [forecast], 'USD', confirmed)
    assert.equal(result.reason, reason)
    assert.equal(result.matchedDays, 0)
    assert.equal(result.delta, null)
    assert.equal(result.estimate, null)
    assert.equal(result.actual, null)
  }
  assert.equal(comparePortfolio([usd, eur], [valid], 'USD', true).total, 3)
  assert.equal(comparePortfolio([usd, eur], [valid], 'EUR', true).total, 9)
  assert.equal(comparePortfolio([eur], [valid], 'USD', true).total, null)
})

test('Zero monthly estimates can have a difference without a percentage', () => {
  const day = '2024-02-16'
  const result = compareAzureSpend(bill(charge(day, 5)), [sample(day, price(0))], 'USD')
  assert.equal(result.estimate, 0)
  assert.equal(result.delta, 5)
  assert.equal(result.ratio, null)
})
