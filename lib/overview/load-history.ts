// Open Backup UI v1.4.0
import { investigationSessionSchema, taskSchema, validId } from '../investigation/model'
import { z } from 'zod'
import { readOperationsCollection } from '../operations/load'
import { isProtectionSession } from '../operations/model'
import { collection, type Reader } from '../vbm-dashboard/load'
import { jobSchema, sessionSchema } from '../vbm-dashboard/model'
import { vbrKind } from './inventory'
import { pulseSectionForCategory } from './pulse-filters'
import { protectedType, resourceLabel } from '../protected-data/cloud-types'
import { historyWindow, unsupportedVbmObjects, type HistoryDays, type HistoryMode, type HistoryOutcome, type HistoryResult, type HistoryRow } from './history'
import type { VbrHistoryEligibility } from './vbr-history-eligibility'

const recordLimit = 10000

// Single-day drilldowns include the native message as plain text. The linked
// session retains the complete log when a long message exceeds the preview.
function resultDetail(raw?: string | null): Pick<HistoryRow,'resultMessage'> {
  const message = raw?.trim()
  if (!message) return {}
  const excerpt = message.length > 1024 ? message.slice(0,1023).replace(/[\uD800-\uDBFF]$/, '') + '…' : message
  return {resultMessage:excerpt}
}

function outcome(value?: string | null): HistoryOutcome {
  switch (value) {
    case 'Succeeded':
    case 'Success': return 'success'
    case 'Warning': return 'warning'
    case 'Failed': return 'failed'
    default: return 'other'
  }
}

// Impose the same inclusive UTC start-time window on both APIs, including older
// servers that interpret their lower-bound filter using the session end time.
function historyRows<T>(records: T[], window: ReturnType<typeof historyWindow>, time: (item: T) => string | null | undefined, makeRow: (item: T) => Omit<HistoryRow, 'startedAt'>) {
  const rows: HistoryRow[] = []
  let missingTime = false
  for (const item of records) {
    const stamp = Date.parse(time(item) || '')
    if (!Number.isFinite(stamp)) {
      missingTime = true
      continue
    }
    if (stamp >= window.start && stamp <= window.end) rows.push({...makeRow(item), startedAt: new Date(stamp).toISOString()})
  }
  return { rows, missingTime }
}

const vbrRecord = taskSchema.pick({
  id: true, sessionType: true, name: true, creationTime: true, endTime: true, state: true, result: true,
  sessionId: true, type: true, restorePointId: true, platformType: true,
}).extend({objectType: z.string().nullish(), platformName: investigationSessionSchema.shape.platformName,
  jobId:investigationSessionSchema.shape.jobId})

export function historyCategory(row: z.infer<typeof vbrRecord>, ownerCategory?:string) {
  // The reported workload has priority. A confirmed job or parent session can
  // identify records for which VBR reports only a generic backup type.
  const platform = row.platformType || row.platformName
  switch (row.sessionType) {
    case 'AgentBackup': case 'EndpointBackup': case 'AgentOperationBackupNow': case 'AgentOperationActiveFull': return 'vbr-computers'
    case 'UnstructuredDataBackupCopy': case 'FileServerSave': return 'vbr-unstructured'
    case 'IrisBackup': case 'SqlLogBackup': case 'OracleLogBackup': case 'PostgreSqlLogBackup': return 'vbr-applications'
  }
  const category = vbrKind({platformName:platform, type:row.objectType, viType:undefined}).category
  if (category==='vbr-iaas-other' && ownerCategory && pulseSectionForCategory('vbr',ownerCategory)==='iaas') return ownerCategory
  if (category !== 'vbr-other') return category
  if (!row.objectType && ['VMware','CloudDirector','HyperV','Nutanix','Proxmox'].includes(platform ?? '')) return 'vbr-vms'
  return ownerCategory
}

export const vbrHistoryPageSchema = z.object({
  data:z.array(vbrRecord),
  pagination:z.object({
    total:z.number().int().nonnegative().optional(), count:z.number().int().nonnegative().optional(),
    skip:z.number().int().nonnegative().optional(), limit:z.number().int().positive().optional(),
  }).optional(),
})

export type ParsedVbrHistoryPage = z.infer<typeof vbrHistoryPageSchema>
function finishedAt(start?: string | null, end?: string | null) {
  const ms = Date.parse(end ?? '')
  return Number.isFinite(ms) && ms >= Date.parse(start ?? '') ? new Date(ms).toISOString() : undefined
}
export function checkVbrHistoryPage({data,pagination:meta}:ParsedVbrHistoryPage, offset:number, previousTotal:number|undefined, seen:ReadonlySet<string>, limit:number) {
  const total=meta?.total ?? previousTotal
  const next=offset+data.length
  if ((meta?.skip!==undefined && meta.skip!==offset) || (meta?.count!==undefined && meta.count!==data.length) ||
      (total!==undefined && (next>total || (previousTotal!==undefined && previousTotal!==total))) ||
      (!data.length && total!==undefined && next<total) || data.length>limit ||
      new Set(data.map(row=>row.id)).size!==data.length || data.some(row=>seen.has(row.id))) return null
  return {total,finished:total!==undefined ? next===total : data.length<(meta?.limit ?? limit)}
}

export function vbrHistoryPath(mode:HistoryMode, window:ReturnType<typeof historyWindow>, parent?:string) {
  const params = new URLSearchParams({orderColumn: 'CreationTime', orderAsc: 'false', createdAfterFilter: window.after, createdBeforeFilter: new Date(window.end + 1).toISOString()})
  return parent ? '/api/v1/sessions/' + parent + '/taskSessions'
    : (mode === 'objects' ? '/api/v1/taskSessions?' : '/api/v1/sessions?') + params
}

export function classifyVbrHistory(evidence:{data:z.infer<typeof vbrRecord>[];complete:boolean;available:boolean}, mode:HistoryMode,
  window:ReturnType<typeof historyWindow>, now:Date, parent?:string, day?:string, eligibility?:VbrHistoryEligibility):HistoryResult {
  const tasks = mode === 'objects'
  const linked=(row:z.infer<typeof vbrRecord>)=>!eligibility || (tasks ? !!eligibility.parentIds?.has(row.sessionId || parent || '') : eligibility.jobIds.has(row.jobId || ''))
  const missingType = evidence.data.some(row => linked(row) && (!row.sessionType || (tasks && !row.type)))
  const wrongParent = parent && evidence.data.some(row => row.sessionId && row.sessionId !== parent)
  const records = evidence.data.filter(row => {
    if ((parent && row.sessionId && row.sessionId!==parent) || !isProtectionSession(row) || (tasks && row.type !== 'Backup' && row.type !== 'Replica')) return false
    return linked(row)
  })
  const {rows, missingTime} = historyRows(records, parent && !day ? {...window,start:0} : window, row => row.creationTime, row => {
    const sessionId = tasks ? row.sessionId || parent : row.id
    return {
      id: 'vbr:' + row.id, source: 'vbr', name: row.name || row.id,
      sessionId: validId(sessionId) ? sessionId : undefined,
      ...(!tasks && !day && validId(row.jobId) ? {jobId:row.jobId, jobName:eligibility?.jobNames?.get(row.jobId), finishedAt:finishedAt(row.creationTime,row.endTime)} : {}),
      recordType: (tasks ? row.objectType
        ? resourceLabel(protectedType({type:row.objectType,platformName:row.platformType || row.platformName}))
        : row.platformType : row.sessionType) || undefined,
      category: historyCategory(row,tasks ? eligibility?.parentCategories?.get(sessionId ?? '') : eligibility?.jobCategories?.get(row.jobId ?? '')),
      restorePointId: tasks && validId(row.restorePointId) ? row.restorePointId : undefined,
      outcome: outcome(row.state === 'Stopped' && !row.result?.isCanceled ? row.result?.result : null),
      ...(day ? resultDetail(row.result?.message) : {}),
      href: validId(sessionId) ? '/vbr/sessions/' + sessionId : null,
    }
  })
  const warnings: string[] = eligibility && !eligibility.complete ? ['Some VBR workload-to-job links could not be verified. Only confirmed job runs are shown.'] : []
  if (!evidence.complete) warnings.push('VBR session history is partial. Counts cover the loaded records only.')
  if (missingType) warnings.push('Some VBR records had no session or task type and could not be classified.')
  if (missingTime) warnings.push('Some VBR sessions had no usable start time and could not be assigned a day.')
  if (wrongParent) warnings.push('Some tasks belonged to a different session and were excluded.')
  return {rows,warnings,asOf:now.toISOString(),available:evidence.available && eligibility?.available!==false,
    complete:evidence.complete && !missingTime && !missingType && !wrongParent && eligibility?.complete!==false}
}

export async function loadVbrHistory(read: Reader, mode: HistoryMode, days: HistoryDays, now = new Date(), parent?: string, day?: string, eligibility?:VbrHistoryEligibility): Promise<HistoryResult> {
  if (parent && (mode !== 'objects' || !validId(parent))) throw new Error('Invalid parent session.')
  const window = historyWindow(days, now, day)
  if (window.end < window.start) return {rows:[], available:true, complete:true, warnings:[], asOf:now.toISOString()}
  const evidence = await readOperationsCollection(read, vbrHistoryPath(mode,window,parent), vbrRecord, recordLimit, undefined, true)
  return classifyVbrHistory(evidence,mode,window,now,parent,day,eligibility)
}

const vbmJob = jobSchema.pick({id: true, name: true})
const vbmSession = sessionSchema.pick({id: true, jobId: true, jobType: true, creationTime: true, endTime:true, status: true})
const vbmDaySession = vbmSession.extend({details:sessionSchema.shape.details.catch(undefined)})

export async function loadVbmHistory(read: Reader, mode: HistoryMode, days: HistoryDays, now = new Date(), day?: string): Promise<HistoryResult> {
  if (mode === 'objects') return unsupportedVbmObjects
  const window = historyWindow(days, now, day)
  if (window.end < window.start) return {rows:[], available:true, complete:true, warnings:[], asOf:now.toISOString()}
  const params = new URLSearchParams({endTimeLowerBound: window.after})
  const [sessions, jobs] = await Promise.all([
    collection<z.infer<typeof vbmDaySession>>(read, '/v8/JobSessions?' + params, day ? vbmDaySession : vbmSession, row => row.id, recordLimit),
    collection(read, '/v8/Jobs', vbmJob, row => row.id),
  ])
  const names = new Map(jobs.data.map(job => [job.id, job.name]))
  // JobSessions is a dedicated backup/copy collection. Older records can omit
  // jobType; an explicitly different/future job kind has no established meaning here.
  const known = sessions.data.filter(row => !row.jobType || row.jobType === 'Backup' || row.jobType === 'Copy')
  const {rows, missingTime} = historyRows(known, window, row => row.creationTime, row => ({
    id: 'vbm:' + row.id, source: 'vbm', name: (row.jobId && names.get(row.jobId)) || (row.jobType === 'Copy' ? 'Backup copy session ' : 'Backup session ') + row.id.slice(0, 8),
    outcome: outcome(row.status),
    ...(!day && validId(row.jobId) && validId(row.id) ? {
      jobId:row.jobId, jobName:names.get(row.jobId) || row.jobId, sessionId:row.id, finishedAt:finishedAt(row.creationTime,row.endTime),
    } : {}),
    ...(day ? resultDetail(row.details) : {}),
    recordType: row.jobType === 'Copy' ? 'Backup copy' : 'Backup',
    href: validId(row.id) && validId(row.jobId) ? '/vbm/jobs/' + row.jobId + '/sessions?session=' + row.id : null,
  }))
  const warnings: string[] = []
  if (!sessions.complete) warnings.push(sessions.available ? 'Microsoft 365 session history is partial. Counts cover the loaded records only.' : 'Microsoft 365 job sessions could not be read. Check the connection and permissions.')
  if (!jobs.complete && sessions.available) warnings.push('Some Microsoft 365 job names are unavailable.')
  if (known.length !== sessions.data.length) warnings.push('Some Microsoft 365 sessions reported an unrecognized job type and were excluded.')
  if (missingTime) warnings.push('Some Microsoft 365 sessions had no usable start time and could not be assigned a day.')
  return {rows, warnings, asOf:now.toISOString(), available: sessions.available, complete: sessions.complete && !missingTime && known.length === sessions.data.length}
}
