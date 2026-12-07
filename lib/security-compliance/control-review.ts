// Open Backup UI v1.4.0
import type { VbrRevision } from '../vbr/revision'
import { isConfigBackupCheck } from './config-backup-review'
import type { SecurityCheck } from './model'

const controls = {
  MfaEnabledInBackupConsole:'mfa',
  ManualLinuxHostAuthentication:'hostTrust',
  ViProxyTrafficEncrypted:'proxy',
  LinuxServersUsingSSHKeys:'ssh',
} as const
export type ControlKind = typeof controls[keyof typeof controls]
export function controlKind(type:SecurityCheck['type'], revision?:VbrRevision):ControlKind|null {
  if (!type || !Object.hasOwn(controls,type)) return null
  const kind = controls[type as keyof typeof controls]
  if (revision && ((kind === 'mfa' && revision === '1.3-rev0') ||
    (kind === 'hostTrust' && !['1.3-rev2','1.3-rev3'].includes(revision)))) return null
  return kind
}
const credentialChecks = new Set(['PasswordsRotation','EncryptionPasswordsComplexityRules','CredentialsPasswordsComplexityRules'])
export function fixMethod(check:SecurityCheck, revision?:VbrRevision) {
  if (check.status !== 'Violation') return null
  if (credentialChecks.has(check.type || '') || controlKind(check.type,revision) === 'ssh') return 'credentials'
  if (controlKind(check.type,revision) || isConfigBackupCheck(check.type)) return 'inline'
  return 'manual'
}
export const methodLabels = {inline:'Inline fix',credentials:'Review credentials',manual:'Manual steps'} as const
export type ControlReview = {kind:ControlKind;targets:{id:string;name:string;version:string}[];keys:{id:string;name:string}[]}
export type ControlReceipt = {state:'updated'}|{state:'started';id:string}|{state:'approval';id:string}
