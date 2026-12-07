// Open Backup UI v1.4.0
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { readOperationsCollection } from '../operations/load'
import { TopologyRequestError } from '../topology/load'
import type { VbrRevision } from '../vbr/revision'
import type { VbrReader } from '../server/vbr-read'
import { checkSchema, runSchema, scheduleSchema, type ComplianceData, type AnalyzerSchedule, type ScheduleEmail, type AnalyzerAction, pendingRun } from './model'

export const analyzer = '/api/v1/securityAnalyzer'
const resultPath = analyzer + '/bestPractices'
export const versionOf = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
function scheduleEmail(settings: AnalyzerSchedule): ScheduleEmail {
  const custom = settings.customNotificationSettings
  return {enabled:settings.sendScanResults === true,recipients:settings.recipients || '',
    mode:settings.notificationType === 'UseCustomNotificationSettings' ? 'UseCustomNotificationSettings':'UseGlobalNotificationSettings',
    subject:custom?.subject ?? '',onSuccess:custom?.notifyOnSuccess ?? true,onWarning:custom?.notifyOnWarning ?? true,onError:custom?.notifyOnError ?? true}
}
export async function analyzerRevision(getRevision: () => Promise<VbrRevision>): Promise<VbrRevision> {
  try { return await getRevision() }
  catch (error) {
    // Security administrators may read the analyzer without access to serverInfo.
    if (error instanceof TopologyRequestError && error.status === 403) return '1.3-rev0'
    throw error
  }
}
export async function loadChecks(read: VbrReader, rev: VbrRevision) {
  if (rev === '1.3-rev3') {
    return readOperationsCollection(path => read(path, rev), resultPath, checkSchema)
  }
  const {items} = z.object({items:z.array(checkSchema)}).parse(await read(resultPath, rev))
  return {data: items, complete: true}
}
export async function loadCompliance(read: VbrReader, revision: VbrRevision, source: string, sourceKey: string): Promise<ComplianceData> {
  const [checks, last, timing] = await Promise.all([
    loadChecks(read,revision),
    Promise.resolve().then(async () => ({run: runSchema.parse(await read(analyzer + '/lastRun',revision)), unavailable:false}))
      .catch((err: unknown) => ({run:null, unavailable:!(err instanceof TopologyRequestError && err.status === 404)})),
    Promise.resolve().then(async () => {
      const schedule = scheduleSchema.parse(await read(analyzer + '/schedule',revision))
      return {daily: schedule.dailyScanEnabled === true, time:schedule.dailyScanLocalTime || null, version:versionOf(schedule),mail:scheduleEmail(schedule)}
    }).catch(() => null),
  ])
  return { source, sourceKey, revision, checks:checks.data, complete:checks.complete,
    lastRun:last.run, runUnavailable:last.unavailable, schedule:timing }
}
export async function prepareAction(read: VbrReader, revision: VbrRevision, action: AnalyzerAction): Promise<{path:string;method:'POST'|'PUT';body?:unknown}> {
  if (action.action === 'schedule') {
    const current = scheduleSchema.parse(await read(analyzer + '/schedule',revision))
    if (action.expectedVersion !== versionOf(current)) throw new TopologyRequestError('The analyzer schedule changed. Refresh it before saving.',409)
    const mail = action.mail
    const next: AnalyzerSchedule = {...current, dailyScanEnabled:action.daily, sendScanResults:mail.enabled}
    if (action.daily) next.dailyScanLocalTime = action.time + ':00'
    if (mail.enabled) {
      next.recipients = mail.recipients.trim()
      next.notificationType = mail.mode
      if (mail.mode === 'UseCustomNotificationSettings') {
        next.customNotificationSettings = {...current.customNotificationSettings, subject:mail.subject,
          notifyOnSuccess:mail.onSuccess, notifyOnWarning:mail.onWarning, notifyOnError:mail.onError}
      }
    }
    return {path:analyzer + '/schedule', method:'PUT', body:next}
  }
  if (action.action === 'analyze') {
    let run
    try { run = runSchema.parse(await read(analyzer + '/lastRun',revision)) }
    catch (error) { if (!(error instanceof TopologyRequestError && error.status === 404)) throw error }
    if (pendingRun(run?.state)) throw new TopologyRequestError('A security scan is already running.',409)
    return {path:analyzer + '/start', method:'POST'}
  }
  const checks = await loadChecks(read, revision)
  const row = checks.data.find(item => item.id.toLowerCase() === action.id.toLowerCase())
  if (!row) throw new TopologyRequestError('This security check is unavailable.',404)
  if (row.status !== action.expectedStatus || (action.action === 'reset' ? row.status !== 'Suppressed' : row.status === 'Suppressed'))
    throw new TopologyRequestError('The check status changed or cannot perform this action. Refresh the check.',409)
  return action.action === 'exclude'
    ? {path:resultPath + '/' + row.id + '/suppress', method:'POST', body:{note:action.reason}}
    : {path:resultPath + '/' + row.id + '/reset', method:'POST'}
}
