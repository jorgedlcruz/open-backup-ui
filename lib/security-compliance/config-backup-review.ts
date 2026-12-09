// Open Backup UI v1.5.0
const configBackupChecks = new Set([
  'ConfigurationBackupEnabled',
  'ConfigurationBackupEncryptionEnabled',
  'ConfigurationBackupEnabledAndEncrypted',
])

export function isConfigBackupCheck(type: string | null | undefined): boolean {
  return !!type && configBackupChecks.has(type)
}

export type ConfigBackupReview = {
  version: string
  enableBackup: boolean
  enableSchedule: boolean
  enableEncryption: boolean
  passwords: {id: string; name: string}[]
  passwordId: string | null
  ready: boolean
}
