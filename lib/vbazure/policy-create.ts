// Open Backup UI v1.6.0
import type { Schedule } from './policy-templates'

/** Browser-facing selections. Azure tenant, subscription and region bindings are resolved server-side. */
export type PolicyChoice = {
  id: string
  name: string
  detail?: string
  tier?: string
  target?: number
  schedules?: Schedule[]
  requiresStorage?: boolean
  requiresArchive?: boolean
  hasArchive?: boolean
}

export type PolicyOptions = {
  source: { id: string; name: string }
  accounts: PolicyChoice[]
  repositories: PolicyChoice[]
  slas: PolicyChoice[]
  storage: PolicyChoice[]
  regions: PolicyChoice[]
  timeZone: string
}

export type PolicyVm = {
  id: string
  name: string
  region: string
  regionId: string
  resourceGroup: string
  subscription: string
  protected: boolean
  disabledReason?: string
  os?: string
  sizeGB?: number
}

export type PolicyVmPage = { items: PolicyVm[]; total: number }

export type PolicyDraft = {
  kind: 'classic' | 'sla'
  name: string
  description?: string
  accountId: string
  vmIds: string[]
  enabled: boolean
  applicationAware?: boolean
  copyTags?: boolean
  retryCount?: number
  slaId?: string
  storageId?: string
  snapshotHours?: number[]
  snapshotsToKeep?: number
  backupHours?: number[]
  backupDays?: number
  repositoryId?: string
  weekdaysOnly?: boolean
}

export type PolicyReview = {
  token: string
  expiresAt: string
  monthlyUsd?: number
  warning?: string
  warnings?: string[]
}
export type PolicyCreated = { id: string; name: string }
