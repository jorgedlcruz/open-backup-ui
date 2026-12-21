// Open Backup UI v1.6.0
import { costKeys, type AzureCosts, type CostComponents } from './costs'

/** Prices are the monthly prediction as observed, never a sum of daily expenditure. */
export type DailyCostRow = {
  policyId: string
  policyName: string
  region: string
  currency: string
  total: number
  objectCount: number
  costs: CostComponents
}

export type DailyCostSnapshot = {
  date: string
  capturedAt: string
  complete: boolean
  rows: DailyCostRow[]
  unpricedPolicies: number
}

export type AzureCostHistory = {
  source: { id: string; name: string }
  asOf: string
  days: number
  snapshots: DailyCostSnapshot[]
  warning?: string
  warnings?: string[]
}

export function summarizePrediction(data: AzureCosts, capturedAt: string): DailyCostSnapshot {
  const groups = new Map<string, DailyCostRow>()
  let unpricedPolicies = 0
  for (const policy of data.estimates) {
    if (!policy.enabled) continue
    const currency = policy.currency
    if (!currency || !policy.rows.length) {
      unpricedPolicies++
      continue
    }
    let missing = !!policy.issue
    for (const row of policy.rows) {
      if (row.total == null || !Number.isFinite(row.total) || row.total < 0) {
        missing = true
        continue
      }
      const key = JSON.stringify([policy.id, currency, row.region])
      const group = groups.get(key) ?? {
        policyId: policy.id, policyName: policy.name, region: row.region, currency,
        total: 0, objectCount: 0, costs: {} as CostComponents,
      }
      group.objectCount++
      group.total += row.total
      for (const category of costKeys) {
        const value = row.costs[category]
        if (value === undefined) continue
        const previous = group.costs[category]
        group.costs[category] = value === null || previous === null ? null : (previous ?? 0) + value
      }
      groups.set(key, group)
    }
    if (missing) unpricedPolicies++
  }
  return {
    date: capturedAt.slice(0, 10), capturedAt, rows: Array.from(groups.values()),
    unpricedPolicies, complete: !unpricedPolicies && !data.warnings?.length,
  }
}
