// Open Backup UI v1.6.0
import { matchingPredictions } from './cost-atlas'
import { costSummary, type AzureCostPolicy, type CostFilters } from './costs'

type Estimate = {
  policy: AzureCostPolicy
  total: number
  partial: boolean
  snapshot: number | null
  backup: number | null
  archive: number | null
}

// Don't project an incomplete price into a full category estimate.
function add(previous: number | null, amount: number | null | undefined) {
  return previous == null || amount == null ? null : previous + amount
}

export function optimizationRows(estimates: AzureCostPolicy[], filters: CostFilters) {
  const { entries, total } = costSummary(matchingPredictions(estimates, filters.search), { ...filters, search: '' })
  const groups = new Map<string, Estimate>()
  for (const { policy, row } of entries) {
    const item = groups.get(policy.id) ?? {
      policy, total: 0, partial: !!policy.issue, snapshot: 0, backup: 0, archive: 0,
    }
    groups.set(policy.id, item)
    if (row.total == null) {
      item.partial = true
      continue
    }
    item.total += row.total
    item.snapshot = add(item.snapshot, row.costs.snapshotCost)
    item.backup = add(item.backup, row.costs.backupCost)
    item.archive = add(item.archive, row.costs.archiveCost)
  }
  return [...groups.values()].filter(item => item.total > 0)
    .sort((a, b) => b.total - a.total || a.policy.name.localeCompare(b.policy.name))
    .map(item => ({
      ...item, share: total ? item.total / total : 0,
      reviewArchive: !item.partial && !!item.policy.retention?.longTermBackup &&
        item.policy.retention.archiveConfigured === false && (item.backup ?? 0) > 0 &&
        !item.policy.rows.some(row => row.costs.archiveCost === null || (row.costs.archiveCost ?? 0) > 0),
    }))
}
