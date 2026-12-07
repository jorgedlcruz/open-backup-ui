// Open Backup UI v1.4.0
import { z } from 'zod'
import type { VbrRevision } from '../vbr/revision'

export const checkSchema = z.object({
  id: z.string().uuid(), bestPractice: z.string(), status: z.string(),
  type: z.string().nullish(), group: z.string().nullish(), note: z.string().nullish(),
})
export type SecurityCheck = z.infer<typeof checkSchema>
export const statuses: Record<string, string> = {
  OK: 'Passed', Violation: 'Not implemented', Suppressed: 'Excluded',
  UnableToCheck: 'Unable to check', None: 'Not checked', Analyzing: 'Analyzing',
}
export const groups: Record<string, string> = {General: 'Backup infrastructure security', Product: 'Product configuration'}
export const checkFilter = (check: SecurityCheck) => {
  if (check.status === 'OK' || check.status === 'Violation' || check.status === 'Suppressed') return check.status
  return 'Other'
}
export const scheduleSchema = z.object({
  dailyScanEnabled: z.boolean().optional(), dailyScanLocalTime: z.string().nullish(),
  sendScanResults: z.boolean().optional(), recipients: z.string().nullish(), notificationType: z.string().nullish(),
  customNotificationSettings: z.object({
    subject: z.string().nullish(), notifyOnSuccess: z.boolean().optional(), notifyOnWarning: z.boolean().optional(), notifyOnError: z.boolean().optional(),
  }).passthrough().nullish(),
}).passthrough()
export type AnalyzerSchedule = z.infer<typeof scheduleSchema>
export const emailSchema = z.object({
  enabled:z.boolean(), recipients:z.string().max(2048), mode:z.enum(['UseGlobalNotificationSettings','UseCustomNotificationSettings']),
  subject:z.string().max(512), onSuccess:z.boolean(), onWarning:z.boolean(), onError:z.boolean(),
}).strict().superRefine((mail, context) => {
  if (mail.enabled && !mail.recipients.split(';').every(recipient => z.string().email().safeParse(recipient.trim()).success))
    context.addIssue({code:'custom',message:'Enter valid email recipients separated by semicolons.'})
  if (mail.enabled && mail.mode === 'UseCustomNotificationSettings' && !mail.subject.trim())
    context.addIssue({code:'custom',message:'Enter a notification subject.'})
})
export type ScheduleEmail = z.infer<typeof emailSchema>
export const runSchema = z.object({
  id: z.string().uuid(), creationTime: z.string(), state: z.string(), endTime: z.string().nullish(),
  result: z.object({result: z.string().nullish()}).nullish(),
})
export type ComplianceSnapshot = {
  revision?: VbrRevision
  source: string; sourceKey: string; checks: SecurityCheck[]; complete: boolean
  lastRun: z.infer<typeof runSchema> | null; runUnavailable: boolean
  schedule: {daily: boolean; time: string | null; version: string; mail: ScheduleEmail} | null
}
const common = {sourceKey: z.string().regex(/^[a-f0-9]{64}$/), confirmed: z.literal(true)}
const checkFields = {...common, id: z.string().uuid(), expectedStatus: z.string().min(1).max(60)}
export const actionSchema = z.discriminatedUnion('action', [
  z.object({...common, action: z.literal('analyze')}).strict(),
  z.object({...checkFields, action: z.literal('exclude'), reason: z.string().trim().max(1024)}).strict(),
  z.object({...checkFields, action: z.literal('reset')}).strict(),
  z.object({...common, action: z.literal('schedule'), daily: z.boolean(), time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), mail:emailSchema, expectedVersion: z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
])
export type AnalyzerAction = z.infer<typeof actionSchema>
export type ComplianceData = ComplianceSnapshot
export const analyzerGuide = 'https://helpcenter.veeam.com/docs/vbr/userguide/best_practices_analyzer.html'
export const pendingRun = (state?: string | null) => !!state && !['Stopped','Finished','Completed','Failed','Success','Warning'].includes(state)
