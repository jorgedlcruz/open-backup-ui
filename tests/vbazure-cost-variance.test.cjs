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
const detailedColumns = ['PreTaxCost', 'CostUSD', 'UsageDate', 'ResourceId', 'Currency'].map(name => ({ name }))
const resource = '/subscriptions/' + id + '/resourceGroups/Vault/providers/Microsoft.Storage/storageAccounts/backup'
const sample = (date, ...rows) => ({ date, complete: true, unpricedPolicies: 0, rows })
const price = (total, currency = 'USD') => ({ total, currency })
const charge = (date, actual, currency = 'USD') => ({ date, currency, actual })
const bill = (...days) => ({ days, from: '2024-02-01', to: '2024-02-29', resourceGroups: ['Vault'] })

test('Cost Management receives a daily resource query with native and USD sums and optional backup groups', async () => {
  const groups = ['Vault', 'Vault_2']
  const result = await queryAzureSpend(id, groups, async (path, body) => {
    assert.equal(path, '/subscriptions/' + id + '/providers/Microsoft.CostManagement/query?api-version=2025-03-01')
    assert.deepEqual(body, {
      type: 'ActualCost', timeframe: 'MonthToDate',
      dataset: {
        granularity: 'Daily',
        aggregation: {
          totalCost: { name: 'PreTaxCost', function: 'Sum' },
          totalCostUSD: { name: 'CostUSD', function: 'Sum' },
        },
        grouping: [{ type: 'Dimension', name: 'ResourceId' }, { type: 'Dimension', name: 'ResourceLocation' }],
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

test('Per-resource rows retain provider USD, native zero and credits while days sum only the billing currency', async () => {
  const nested = resource + '/blobServices/default'
  const result = await queryAzureSpend(id.toUpperCase(), ['Vault'], async () => ({ properties: {
    columns: detailedColumns, rows: [
      [4.25, 5.42, 20240202, resource.toUpperCase(), 'gbp'],
      [-1, -1.27, '20240202', nested + '/', 'GBP'],
      [0, 0, 20240201, resource, 'GBP'],
      [3, 3, 20240202, resource, 'USD'],
    ],
  } }), now)
  assert.deepEqual(result.days, [charge('2024-02-01', 0, 'GBP'), charge('2024-02-02', 3.25, 'GBP'), charge('2024-02-02', 3)])
  assert.deepEqual(result.lines, [
    { ...charge('2024-02-02', 4.25, 'GBP'), usd: 5.42, resourceId: resource.toLowerCase() },
    { ...charge('2024-02-02', -1, 'GBP'), usd: -1.27, resourceId: nested.toLowerCase() },
    { ...charge('2024-02-01', 0, 'GBP'), usd: 0, resourceId: resource.toLowerCase() },
    { ...charge('2024-02-02', 3), usd: 3, resourceId: resource.toLowerCase() },
  ])
})

test('Missing or non-resource identifiers remain unattributed and are counted exactly once', async () => {
  const ids = [null, '', 'Unassigned', '/subscriptions/' + id, '/subscriptions/' + id + '/resourceGroups/Vault']
  const result = await queryAzureSpend(id, [], async () => ({ properties: {
    columns: [...columns, { name: 'RESOURCEID' }], rows: ids.map(value => ['GBP', 20240201, 2, value]),
  } }), now)
  assert.deepEqual(result.days, [charge('2024-02-01', 2 * ids.length, 'GBP')])
  assert.deepEqual(result.lines, ids.map(() => ({ ...charge('2024-02-01', 2, 'GBP'), resourceId: '' })))
})

test('The aggregate fallback preserves the requested filter and returns native days without resource lines', async () => {
  const result = await queryAzureSpend(id, ['Vault'], async (_, body) => {
    assert.deepEqual(body.dataset, {
      granularity: 'Daily', aggregation: { totalCost: { name: 'PreTaxCost', function: 'Sum' } },
      filter: { dimensions: { name: 'ResourceGroup', operator: 'In', values: ['Vault'] } },
    })
    return { properties: { columns, rows: [['GBP', 20240201, 8]] } }
  }, now, false)
  assert.deepEqual(result, bill(charge('2024-02-01', 8, 'GBP')))
  const noResourceId = await queryAzureSpend(id, ['Vault'], async () => ({ properties: {
    columns: [...columns, { name: 'CostUSD' }], rows: [['GBP', 20240201, 8, 10]],
  } }), now)
  assert.deepEqual(noResourceId, result)
  const empty = await queryAzureSpend(id, ['Vault'], async () => ({
    properties: { columns: detailedColumns, rows: [] },
  }), now)
  assert.deepEqual(empty, { ...bill(), lines: [] })
})

test('Detailed billing rejects partial pages, malformed amounts and foreign resources before returning any total', async () => {
  const valid = [4.25, 5.42, 20240202, resource, 'GBP']
  const properties = { columns: detailedColumns, rows: [valid] }
  const other = resource.replace(id, 'f4d3dfb6-71c4-45f6-a9b0-fa02346187c8')
  for (const result of [
    { nextLink: '/next', properties }, { partial: true, properties },
    { properties: { ...properties, nextLink: '/next' } }, { properties: { ...properties, partial: true } },
    { properties: { columns: [...detailedColumns, { name: 'ResourceGroup' }], rows: [
      [1, 2, 20240202, resource.replace('Vault', 'Other'), 'GBP', 'Vault'],
    ] } },
    ...[NaN, Infinity, '2', null].map(usd => ({ properties: { ...properties, rows: [valid, [1, usd, 20240202, resource, 'GBP']] } })),
    ...[other, resource.replace('Vault', 'Other'), { id: resource }].map(value => ({
      properties: { ...properties, rows: [valid, [1, 2, 20240202, value, 'GBP']] },
    })),
  ]) {
    await assert.rejects(queryAzureSpend(id, ['Vault'], async () => result, now), /incomplete cost data/)
  }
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
