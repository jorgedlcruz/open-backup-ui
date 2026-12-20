// Open Backup UI v1.6.0
import { historyFacets, type HistorySeries } from './cost-explorer'
import type { AzureCostHistory } from './cost-history'
import type { AzureCostPolicy, CostFilters } from './costs'

export function costAtlasHref(params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) for (const item of [value].flat()) query.append(key, item)
  }
  return '/vbazure/cost-atlas' + (query.size ? '?' + query : '')
}

// Include retired policies and regions in the selectors. A historical price
// must still be reachable when its policy has disappeared from the live map.
export function atlasScope(live: AzureCostPolicy[], history: AzureCostHistory | undefined, params: Pick<URLSearchParams, 'get' | 'getAll'>) {
  const requested = params.get('currency')?.toUpperCase()
  const currency = requested && /^[A-Z]{3}$/.test(requested) ? requested
    : live.find(p => p.currency)?.currency || history?.snapshots.findLast(day => day.rows.length)?.rows[0].currency || ''
  const saved = history && historyFacets(history, currency)
  const currencies = new Set(saved?.currencies)
  const policies = new Map(saved?.policies.map(p => [p.value, p.label]))
  const regions = new Set(saved?.regions.map(r => r.value))
  if (currency) currencies.add(currency)
  for (const policy of live) {
    if (policy.currency) currencies.add(policy.currency)
    if (policy.currency !== currency) continue
    policies.set(policy.id, policy.name)
    for (const row of policy.rows) regions.add(row.region)
  }
  const filters: CostFilters = {
    currency, search: params.get('q') ?? '',
    policies: [...new Set(params.getAll('policy').filter(Boolean))],
    regions: [...new Set(params.getAll('region').filter(Boolean))],
  }
  for (const id of filters.policies) if (!policies.has(id)) policies.set(id, id)
  for (const name of filters.regions) regions.add(name)
  return {
    filters, currencies: [...currencies].sort(),
    policies: [...policies].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label)),
    regions: [...regions].sort().map(value => ({ value, label: value })),
  }
}

// Daily snapshots are aggregated by policy and region. Keep the shared
// search at that level and offer per-object search in the live table.
export function matchingPredictions(live: AzureCostPolicy[], search: string) {
  const needle = search.trim().toLocaleLowerCase()
  if (!needle) return live
  return live.map(policy => policy.name.toLocaleLowerCase().includes(needle) ? policy : {
    ...policy, rows: policy.rows.filter(row => row.region.toLocaleLowerCase().includes(needle)),
  })
}

// Don't draw an empty month before a new installation's first capture.
// Keep gaps within the recorded period and the full range for export.
export function chartWindow(series: HistorySeries): HistorySeries {
  const start = series.days.findIndex(day => day.state !== 'missing')
  const offset = start < 0 ? series.days.length : start
  return {
    ...series, days: series.days.slice(offset), values: series.values.slice(offset),
    missing: series.missing - offset,
  }
}
