// Open Backup UI v1.6.0
import type { AzurePolicy } from './model'

export const costCategories = {
  snapshotCost: 'Snapshots',
  backupCost: 'Backups',
  archiveCost: 'Archive',
  continuousBackupCost: 'Continuous backup',
  trafficCost: 'Network traffic',
  transactionCost: 'Transactions',
}
export type CostCategory = keyof typeof costCategories
export const costKeys = Object.keys(costCategories) as CostCategory[]
export type CostComponents = Partial<Record<CostCategory, number | null>>

export type CostRetention = {
  snapshots: string[]
  longTermBackup?: string
  archiveConfigured?: boolean
  snapshotWarning?: boolean
}

export type AzureCostRow = {
  id: string
  objectId?: string
  name: string
  region: string
  total: number | null
  costs: CostComponents
}

export type AzureCostPolicy = Pick<AzurePolicy, 'id' | 'name' | 'mode' | 'type' | 'enabled'> & {
  currency: string | null
  rows: AzureCostRow[]
  issue?: string
  retention?: CostRetention
  warnings: string[]
  assumptions: { label: string; ratio: number }[]
}

export type AzureCosts = { estimates: AzureCostPolicy[]; warnings?: string[] }

export type CostFilters = { policies: string[]; regions: string[]; search: string; currency: string }
export type RegionalCost = { name: string; total: number; count: number }

export function costTotalsByCurrency({ estimates }: AzureCosts) {
  const currencies = new Set(estimates.flatMap(policy => policy.currency ? [policy.currency] : []))
  return Array.from(currencies).map(currency => {
    const { total, regions } = costSummary(estimates, { currency, policies: [], regions: [], search: '' })
    return { currency, total, regions }
  })
}

export function costSummary(estimates: AzureCostPolicy[], filters: CostFilters) {
  const regions = new Map<string, RegionalCost>()
  const policies = new Set<string>()
  const objects = new Set<string>()
  const costs: CostComponents = {}
  const query = filters.search.trim().toLowerCase()
  const entries: { policy: AzureCostPolicy; row: AzureCostRow }[] = []
  let total = 0
  let unknown = 0
  for (const policy of estimates) {
    if (policy.currency !== filters.currency || (filters.policies.length && !filters.policies.includes(policy.id))) continue
    for (const row of policy.rows) {
      if (filters.regions.length && !filters.regions.includes(row.region)) continue
      if (query && ![row.name, row.region, policy.name, policy.type, policy.mode].some(value => value.toLowerCase().includes(query))) continue
      entries.push({ policy, row })
      // A cost is one priced object in one policy. A policy's allowed region
      // list is scope, not a distribution key for its monthly price.
      if (row.total === null) {
        unknown++
        continue
      }
      policies.add(policy.id)
      objects.add(row.id)
      const region = regions.get(row.region) ?? { name: row.region, count: 0, total: 0 }
      region.count++
      region.total += row.total
      regions.set(region.name, region)
      total += row.total
      for (const key of costKeys) {
        const amount = row.costs[key]
        if (amount !== undefined) {
          costs[key] = amount === null || costs[key] === null ? null : (costs[key] ?? 0) + amount
        }
      }
    }
  }
  return {
    total: entries.length > unknown ? total : null,
    regions: Array.from(regions.values()).sort((a, b) => b.total - a.total),
    objectCount: objects.size, policyCount: policies.size, unknown, costs,
    entries: entries.sort((a, b) => (b.row.total ?? -1) - (a.row.total ?? -1)),
  }
}
