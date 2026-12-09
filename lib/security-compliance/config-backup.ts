// Open Backup UI v1.5.0
import { z } from 'zod'
import { readOperationsCollection } from '../operations/load'
import type { VbrReader } from '../server/vbr-read'
import { TopologyRequestError } from '../topology/load'
import type { VbrRevision } from '../vbr/revision'
import { isConfigBackupCheck, type ConfigBackupReview } from './config-backup-review'
import { loadChecks, versionOf } from './load'

export const configBackupPath = '/api/v1/configBackup'
const emptyId = '00000000-0000-0000-0000-000000000000'
const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const reviewQuery = z.object({id:z.string().uuid(), sourceKey:digest}).strict()
export const remediationAction = reviewQuery.extend({
  version:digest, expectedStatus:z.literal('Violation'), confirmed:z.literal(true), passwordId:z.string().uuid().optional(),
}).strict()
const timing = z.object({isEnabled:z.boolean(), localTime:z.string().nullish()}).passthrough()
const settingsSchema = z.object({
  isEnabled:z.boolean(), backupRepositoryId:z.string().uuid().nullable(),
  restorePointsToKeep:z.number().int(), notifications:z.object({}).passthrough(),
  schedule:z.object({isEnabled:z.boolean(), daily:timing.nullish(), monthly:timing.nullish()}).passthrough(),
  encryption:z.object({isEnabled:z.boolean(), passwordId:z.string().uuid().nullish()}).passthrough(),
}).passthrough()
type Settings = z.infer<typeof settingsSchema>
const passwordMetadata = z.object({id:z.string().uuid(), hint:z.string().nullish()})

export async function reviewConfigBackup(read:VbrReader, revision:VbrRevision, id:string) {
  const {data} = await loadChecks(read,revision)
  const check = data.find(item=>item.id.toLowerCase() === id.toLowerCase())
  if (!check) throw new TopologyRequestError('This security check is unavailable.',404)
  if (check.status !== 'Violation' || !isConfigBackupCheck(check.type))
    throw new TopologyRequestError('The check status changed or cannot perform this action. Refresh the check.',409)
  const settings = settingsSchema.parse(await read(configBackupPath,revision))
  const needsBackup = check.type !== 'ConfigurationBackupEncryptionEnabled'
  const enableBackup = needsBackup && !settings.isEnabled
  const enableSchedule = needsBackup && !settings.schedule.isEnabled
  const hasKey = !!settings.encryption.passwordId && settings.encryption.passwordId !== emptyId
  const enableEncryption = check.type !== 'ConfigurationBackupEnabled' && (!settings.encryption.isEnabled || !hasKey)
  let passwords:ConfigBackupReview['passwords'] = []
  if (enableEncryption) {
    try {
      const keys = await readOperationsCollection(path=>read(path,revision),'/api/v1/encryptionPasswords',passwordMetadata)
      if (keys.complete) passwords = keys.data.filter(key=>key.id !== emptyId).map(key=>({id:key.id, name:key.hint?.trim() || key.id}))
    } catch (error) {
      if (!(error instanceof TopologyRequestError) || ![403,404].includes(error.status)) throw error
    }
  }
  const hasSchedule = [settings.schedule.daily,settings.schedule.monthly].some(t=>t?.isEnabled && t.localTime)
  const ready = !!settings.backupRepositoryId && settings.backupRepositoryId !== emptyId &&
    (!needsBackup || !!hasSchedule) && (!enableEncryption || passwords.length > 0)
  const review:ConfigBackupReview = {
    version:versionOf({checkId:check.id,type:check.type,settings}), enableBackup, enableSchedule, enableEncryption, ready, passwords,
    passwordId:passwords.find(key=>key.id === settings.encryption.passwordId)?.id ?? null,
  }
  return {settings,review}
}

export async function prepareConfigBackup(read:VbrReader, revision:VbrRevision, action:z.infer<typeof remediationAction>):Promise<Settings> {
  const {settings,review} = await reviewConfigBackup(read,revision,action.id)
  if (review.version !== action.version || !(review.enableBackup || review.enableEncryption || review.enableSchedule))
    throw new TopologyRequestError('Configuration backup settings changed. Review the current settings.',409)
  if (!review.ready) throw new TopologyRequestError('Complete the configuration steps in VBR, then run the analyzer.',409)
  if (review.enableEncryption ? !review.passwords.some(key=>key.id === action.passwordId) : action.passwordId !== undefined)
    throw new TopologyRequestError('Select a saved encryption password.',400)
  return {
    ...settings,
    isEnabled:review.enableBackup || settings.isEnabled,
    schedule:review.enableSchedule ? {...settings.schedule,isEnabled:true} : settings.schedule,
    encryption:review.enableEncryption ? {...settings.encryption,isEnabled:true,passwordId:action.passwordId} : settings.encryption,
  }
}

export function confirmsConfigBackup(response:unknown, expected:Settings) {
  const parsed = settingsSchema.safeParse(response)
  if (!parsed.success) return false
  const current = parsed.data
  return current.isEnabled === expected.isEnabled && current.schedule.isEnabled === expected.schedule.isEnabled &&
    current.encryption.isEnabled === expected.encryption.isEnabled && current.encryption.passwordId === expected.encryption.passwordId &&
    current.backupRepositoryId === expected.backupRepositoryId && current.restorePointsToKeep === expected.restorePointsToKeep
}
