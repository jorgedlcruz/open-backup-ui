// Open Backup UI v1.6.0
import type { AzureRestorePoint } from './object-points'

export const restoreOperations = ['vm', 'disks', 'files', 'sql', 'postgres', 'cosmos', 'vnet', 'retrieve'] as const
export type AzureRestoreAction = typeof restoreOperations[number]
export type AzureRestoreMode = 'original' | 'new' | 'download'

/** Also used immediately before submission against a fresh, object-bound point. */
export function restoreActions(point: AzureRestorePoint, now = Date.now()): AzureRestoreAction[] {
  if (point.corrupted || point.state === 'Corrupted' || point.status === 'failed' || point.retrieval === 'Retrieving') return []
  if (point.kind === 'Archive' || point.tier === 'Archive') {
    const ready = point.retrieval === 'Retrieved' && (!point.retrievedUntil || Date.parse(point.retrievedUntil) > now)
    if (!ready) {
      return ['virtualMachines', 'sql', 'postgresFlexible', 'cosmosDb/repository'].includes(point.source) ? ['retrieve'] : []
    }
  }
  switch (point.source) {
    case 'virtualMachines': return point.hasOsDisk === false ? ['disks', 'files'] : ['vm', 'disks', 'files']
    case 'fileShares': return ['files']
    case 'sql': return ['sql']
    case 'postgresFlexible': return ['postgres']
    case 'cosmosDb/repository': return ['cosmos']
    case 'vnets': return ['vnet']
    // Continuous Cosmos recovery requires a service-specific point-in-time range.
    default: return []
  }
}

export function restoreModes(operation: AzureRestoreAction, point?: Pick<AzureRestorePoint, 'source'>): AzureRestoreMode[] {
  if (operation === 'retrieve') return ['original']
  if (operation === 'cosmos') return ['new']
  if (operation === 'files' && point?.source !== 'fileShares') return ['download', 'original']
  return ['original', 'new']
}
