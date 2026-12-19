// Open Backup UI v1.6.0
import { usage } from '../licensing/model'
import type { AzureInventory, AzureProtection, AzureStatus } from '../vbazure/model'
import { fieldsFor } from './catalog'
import type { AzureSource, Dataset } from './model'

const resourceTypes = ['Virtual machine', 'Azure SQL', 'File share', 'Cosmos DB', 'PostgreSQL', 'Virtual network']
const protectionTypes: AzureProtection[] = ['Snapshot', 'Backup', 'Archive', 'Continuous', 'Other']
const policyStatuses: Record<AzureStatus, string> = {
  success: 'Success', warning: 'Warning', failed: 'Failed', running: 'Running', other: 'Other',
}

// This is also the boundary for guest kiosks. Only fixed category labels and numeric
// totals can cross it, even if an upstream diagnostic names a subscription or host.
export function azureDataset(inventory: AzureInventory, source: AzureSource): Dataset {
  const base = { fields: fieldsFor(source), fetchedAt: inventory.asOf, sourceName: 'Microsoft Azure' }
  if (source === 'azureLicenses') {
    const { used, total, remaining, percent } = usage(inventory.license?.used, inventory.license?.total)
    const complete = used !== null && total !== null
    return { ...base, available: used !== null || total !== null, complete, warnings: complete ? [] : ['Usage or entitlement not reported'], rows: [
      { id: 'instances', name: 'Azure instances', status: complete ? 'Reported' : 'Partial evidence', licensed: total, consumed: used, remaining, utilization: percent },
    ] }
  }
  const complete = !inventory.warnings.length
  const warnings = complete ? [] : ['Collection is incomplete. Totals may be lower than the full environment.']
  if (source === 'azurePolicies') {
    const rows = Object.entries(policyStatuses).flatMap(([id, name]) => {
      const matching = inventory.policies.filter(policy => policy.status === id)
      if (!complete && !matching.length) return []
      const sla = matching.filter(policy => policy.mode === 'SLA').length
      return [{ id, name, status: name, policies: matching.length, classic: matching.length - sla, sla }]
    })
    return { ...base, rows, available: complete || rows.length > 0, complete, warnings }
  }

  const byType = source === 'azureObjects'
  const categories = byType ? [...resourceTypes, 'Other'] : [...protectionTypes, 'Unconfirmed']
  const counts = new Map<string, number>()
  for (const object of inventory.objects) {
    const labels = byType ? [resourceTypes.includes(object.type) ? object.type : 'Other']
      : protectionTypes.filter(kind => object.protection.includes(kind))
    if (!labels.length) labels.push('Unconfirmed')
    for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const rows = categories.filter(name => counts.has(name) || complete && name !== 'Other' && name !== 'Unconfirmed')
    .map(name => ({ id: name, name, status: complete ? 'Reported' : 'Partial evidence', workloads: counts.get(name) ?? 0 }))
  return { ...base, rows, available: complete || rows.length > 0, complete, warnings }
}
