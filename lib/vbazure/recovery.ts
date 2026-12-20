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
  object: {id:string; name:string; type:string; region:string; subscription:string; resourceGroup:string}
  point: AzureRestorePoint
  options: AzureRestoreOptions
}

export type RecoveryReview = {
  ticket: string
  expiresAt: number
  confirmation: string
  summary: [string,string][]
}

export type RecoveryProgress = {
  sessionId:string
  status:AzureStatus
  state:string
  started?:string
  ended?:string
  fileUrl?:string
  fileSession?:{vm:string;ready:boolean;active:boolean;stopping:boolean;pointTime?:string}
  log:{at?:string; status:AzureStatus; message:string}[]
}

export function needsAccount(operation: AzureRestoreAction, mode: AzureRestoreMode) {
  return operation !== 'retrieve' && mode !== 'download'
}
