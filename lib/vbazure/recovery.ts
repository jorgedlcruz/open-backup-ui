// Open Backup UI v1.6.0
import type { AzureRestorePoint } from './object-points'
import type { AzureRestoreAction, AzureRestoreMode } from './restore-actions'
import type { AzureRestoreOptions } from './restore-spec'
import type { AzureStatus } from './model'

export const operations: Record<AzureRestoreAction, string> = {
  vm: 'Virtual machine', disks: 'Individual disks', files: 'File-level recovery',
  sql: 'SQL database', postgres: 'PostgreSQL databases', cosmos: 'Cosmos DB account',
  vnet: 'Virtual network configuration', retrieve: 'Retrieve from archive',
}
export const destinations: Record<AzureRestoreMode, string> = {
  original: 'Original location', new: 'New location', download: 'Download only',
}

export type RestoreContext = {
  source: {id:string; name:string}
  object: {id:string; name:string; type:string; region:string; subscription:string; resourceGroup:string; runtime?:VmRuntime}
  point: AzureRestorePoint
  options: AzureRestoreOptions
}

export type VmReading<T> = {value:T; at:string; via:'Azure'|'Azure portal'|'Veeam'}
export type VmRuntime = {
  powerState?:VmReading<string>
  publicIps?:VmReading<string[]>
  privateIps?:VmReading<string[]>
}

export type VmPlacement = {
  name?:string
  subscriptionId?:string
  runtime?:VmRuntime
  region?:string
  size?:string
  subscription?:string
  resourceGroup?:string
  network?:string
  subnet?:string
  securityGroup?:string
  zone?:string
}
export type VmRecoveryDetails = {
  source:VmPlacement
  target:VmPlacement
  mode?:'original'|'new'
  pointTime?:string
  pointSizeBytes?:number
  pointKind?:string
  startVmAfterRestore?:boolean
  diskCount?:number
  diskSizeInGb?:number
}

export type RecoveryReview = {
  validationWarnings?:string[]
  vmRestore?:VmRecoveryDetails
  ticket: string
  expiresAt: number
  summary: [string,string][]
}

export type RecoveryProgress = {
  saved?:boolean
  operation?:string
  resource?:string
  vmRestore?:VmRecoveryDetails
  sessionId:string
  status:AzureStatus
  state:string
  started?:string
  ended?:string
  fileUrl?:string
  fileSession?:{vm:string;ready:boolean;active:boolean;stopping:boolean;pointTime?:string;objectId?:string}
  log:{at?:string; status:AzureStatus; message:string}[]
}

export function needsAccount(operation: AzureRestoreAction, mode: AzureRestoreMode) {
  return operation !== 'retrieve' && mode !== 'download'
}

/** Only retry idempotent status reads. The worker alone signals file readiness. */
export function recoveryPollDelay(progress?: RecoveryProgress, failure?: {kind: string; status: number}) {
  if (failure) {
    if (failure.kind === 'access') return
    if (failure.kind === 'network' || [408, 429].includes(failure.status) || failure.status >= 500) {
      return failure.status === 429 ? 60_000 : 15_000
    }
    return
  }
  if (!progress || progress.saved) return
  if (progress.fileSession?.stopping) return 2500
  if (!progress.ended && ['running','other'].includes(progress.status)) return 6000
}

export function mountMinutes(progress: RecoveryProgress, checkedAt: number) {
  const files = progress.fileSession
  if (!files?.active || files.ready || files.stopping || progress.saved || progress.ended) return
  const since = progress.log.find(entry => entry.status === 'running' && entry.at)?.at || progress.started
  if (!since || !Number.isFinite(Date.parse(since))) return
  return Math.max(0, Math.floor((checkedAt - Date.parse(since)) / 60_000))
}
