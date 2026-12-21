// Open Backup UI v1.6.0
import type { AzureCostHistory, DailyCostRow } from './cost-history'
import { costCategories, costKeys, type CostComponents } from './costs'

export type ExplorerFilters = { currency: string; policies: string[]; regions: string[]; search: string }
export type CostGroup = 'region' | 'policy'
export type CostDay = {
  date: string
  capturedAt?: string
  state: 'missing' | 'unmatched' | 'complete' | 'partial'
  total: number | null
  rows: DailyCostRow[]
  unpricedPolicies: number
}
export type HistorySeries = ReturnType<typeof historySeries>

export function historyFacets(history: AzureCostHistory, currency: string) {
  const currencies = new Set<string>()
  const regions = new Set<string>()
  const policies = new Map<string, string>()
  for (const snapshot of history.snapshots) {
    for (const row of snapshot.rows) {
      currencies.add(row.currency)
      if (row.currency !== currency) continue
      regions.add(row.region)
      policies.set(row.policyId, row.policyName)
    }
  }
  return {
    currencies: [...currencies].sort(),
    regions: [...regions].sort().map(value => ({ value, label: value })),
    policies: [...policies].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
  }
}

// Each observation is the monthly estimate on that day. Never add prices across dates.
export function historySeries(history: AzureCostHistory, filters: ExplorerFilters, group: CostGroup) {
  const query = filters.search.trim().toLocaleLowerCase()
  const byDate = new Map(history.snapshots.map(day => [day.date, day]))
  const end = Date.parse(history.asOf.slice(0, 10) + 'T00:00:00Z')
  const groups = new Map<string, { id: string; label: string; peak: number }>()
  const days = Array.from({ length: history.days }, (_, index): CostDay => {
    const date = new Date(end - (history.days - 1 - index) * 86400000).toISOString().slice(0, 10)
    const snap = byDate.get(date)
    if (!snap) return { date, state: 'missing', rows: [], total: null, unpricedPolicies: 0 }
    const rows = snap.rows.filter(row => row.currency === filters.currency &&
      (!filters.regions.length || filters.regions.includes(row.region)) &&
      (!filters.policies.length || filters.policies.includes(row.policyId)) &&
      (!query || [row.policyName, row.region].some(name => name.toLocaleLowerCase().includes(query))))
    let total: number | null = null
    const amounts = new Map<string, number>()
    for (const row of rows) {
      const id = group === 'region' ? row.region : row.policyId
      const label = group === 'region' ? row.region : row.policyName
      const amount = (amounts.get(id) ?? 0) + row.total
      amounts.set(id, amount)
      groups.set(id, { id, label, peak: Math.max(groups.get(id)?.peak ?? 0, amount) })
      total = (total ?? 0) + row.total
    }
    return {
      date, capturedAt: snap.capturedAt, rows, total, unpricedPolicies: snap.unpricedPolicies,
      state: !snap.complete ? 'partial' : rows.length ? 'complete' : 'unmatched',
    }
  })
  // Keep series colors stable as the selected day changes. Rank by highest monthly estimate.
  const ranked = [...groups.values()].sort((a,b) => b.peak - a.peak || a.label.localeCompare(b.label))
  const keys = ranked.slice(0, ranked.length > 6 ? 5 : 6)
  const position = new Map(keys.map(({ id }, i) => [id, i]))
  const labels = keys.map(({ label }) => label)
  if (ranked.length > keys.length) labels.push(group === 'region' ? 'Other regions' : 'Other policies')
  const values = days.map(day => {
    const result = Array<number | null>(labels.length).fill(null)
    for (const row of day.rows) {
      const id = group === 'region' ? row.region : row.policyId
      const i = position.get(id) ?? keys.length
      result[i] = (result[i] ?? 0) + row.total
    }
    return result
  })
  const available = days.filter(day => day.total !== null)
  return {
    days, labels, values, available,
    otherIndex: ranked.length > keys.length ? keys.length : -1,
    baseline: days.find(day => day.state === 'complete'),
    latest: available.at(-1),
    partial: days.filter(day => day.state === 'partial').length,
    missing: days.filter(day => day.state === 'missing').length,
    peak: Math.max(0, ...available.map(day => day.total ?? 0)),
  }
}

export function costChange(day: CostDay, baseline?: CostDay) {
  if (!baseline || day.state !== 'complete' || baseline.state !== 'complete' ||
      day.date <= baseline.date || day.total === null || baseline.total === null) return
  const delta = day.total - baseline.total
  return { delta, ratio: baseline.total ? delta / baseline.total : null }
}

export function costMix(day: CostDay) {
  const result: CostComponents = {}
  for (const { costs } of day.rows) {
    for (const key of costKeys) {
      const charge = costs[key]
      if (charge === undefined || result[key] === null) continue
      result[key] = charge === null ? null : (result[key] ?? 0) + charge
    }
  }
  return result
}

export function historyCsv(days: CostDay[], currency: string) {
  function cell(value: unknown) {
    const text = String(value ?? '')
    const safe = typeof value === 'string' && (/^\s*[=+@-]|^[\t\r\n]/.test(text)) ? "'" + text : text
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const lines = [['Date (UTC)', 'Captured (UTC)', 'Status', 'Unpriced policies (source)', 'Currency',
    'Policy ID', 'Policy name', 'Region', 'Objects', 'Estimated monthly total',
    ...costKeys.map(key => costCategories[key] + ' per month')].map(cell).join(',')]
  for (const day of days) {
    for (const row of day.rows.length ? day.rows : [undefined]) {
      lines.push([day.date, day.capturedAt, day.state, day.capturedAt ? day.unpricedPolicies : undefined,
        currency, row?.policyId, row?.policyName, row?.region, row?.objectCount, row?.total,
        ...costKeys.map(key => row?.costs[key])].map(cell).join(','))
    }
  }
  return lines.join('\r\n')
}
