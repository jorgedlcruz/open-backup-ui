// Open Backup UI v1.6.0
export type AzureRead = (path: string, query?: Record<string, string | number | boolean>) => Promise<unknown>
export type AzureProtection = 'Snapshot' | 'Backup' | 'Archive' | 'Continuous' | 'Other'
export type AzureStatus = 'success' | 'warning' | 'failed' | 'running' | 'other'
export type AzureEvent = {
  id: string
  at: string
  kind: AzureProtection
  status: AzureStatus | 'retained'
  policyId?: string
  sessionId?: string
  sizeBytes?: number
  message?: string
  tier?: string
  pointType?: string
  immutableTill?: string
}

export type AzureObject = {
  id: string
  resourceId: string
  name: string
  type: string
  region: string
  subscription: string
  resourceGroup: string
  policyIds: string[]
  protection: AzureProtection[]
  lastBackup?: string
  sizeBytes?: number
  osType?: string
  vmSize?: string
  parentName?: string
  retained?: {
    count: number
    corrupted: number
    byKind: Partial<Record<AzureProtection, number>>
    gfs: string[]
    latest?: import('./object-points').AzureRestorePoint
    direct?: import('./object-points').AzureRestorePoint
  }
  points: AzureEvent[]
  tasks: AzureEvent[]
  pointsComplete: boolean
  tasksComplete: boolean
}

export type AzurePolicy = {
  id: string
  name: string
  type: string
  path: string
  mode: 'Classic' | 'SLA'
  enabled: boolean
  regions: string[]
  protection: AzureProtection[]
  objectCount: number
  status: AzureStatus
  lastRun?: string
  nextRun?: string
  description?: string
  templateId?: string
  templateName?: string
  storageTemplateId?: string
  sla?: { kind: AzureProtection; status: string; percent?: number }[]
}

export type AzureSession = {
  id: string
  name: string
  type: string
  kind: AzureProtection
  policyId?: string
  at: string
  end?: string
  status: AzureStatus
  regions: string[]
  objectCount?: number
  tasksComplete?: boolean
}

export type AzureLicense = {
  type: string
  used?: number
  total?: number
  expires?: string
  usage: { type: string; used: number }[]
}
export type AzureOverview = {
  workers?: { total?: number; running?: number; used?: number; deployed?: number; waitState?: string; averageWait?: string; maximumWait?: string; region?: string; cpuQuota?: string; storageState?: string }
  latest?: { success: number; warning: number; failed: number; running: number }
  storage?: { totalBytes: number; hotBytes: number; coolBytes: number; archiveBytes: number }
  workloads: { type: string; total: number; protected: number }[]
  statistics?: { snapshots: number; backups: number; archives: number }
}

export type AzureInventory = {
  asOf: string
  policies: AzurePolicy[]
  objects: AzureObject[]
  sessions: AzureSession[]
  license: AzureLicense | null
  overview: AzureOverview
  warnings: string[]
}
