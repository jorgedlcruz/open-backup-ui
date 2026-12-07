// Open Backup UI v1.4.0
import { z } from 'zod'
import { investigationSessionSchema, recordStatus, taskSchema, validId, type Session } from '../investigation/model'
import { recoveryCenterPath, sessionHref } from '../navigation/recovery'
import { readOperationsCollection } from '../operations/load'
import { readRecoveryHistoryPage } from '../recovery-center/load'
import type { VbrReader } from '../server/vbr-read'
import { TopologyRequestError } from '../topology/load'
import { historyWindow, type HistoryDays } from './history'
import { vbrKind } from './inventory'
import { cloudProvider } from '../protected-data/cloud-types'
import { vbrRecoveryWarning as recoveryGap, verificationHistoryWarning as historyGap, verificationTasksWarning as taskGap, type RecoveryEvidence, type RecoveryEvidenceRow } from './recovery-evidence'

const task = taskSchema.extend({objectType:z.string().nullish(), status:z.string().nullish()})
type VerificationTask = z.infer<typeof task>
const vmPlatforms = new Set(['VMware', 'HyperV', 'CloudDirector'])
const point = z.object({id:z.string(), platformName:z.string(), name:z.string().trim().min(1)})

// A scan or a run-level result cannot establish that a named VM passed.
// Backup task sessions identify the processed object by name and platform.
function vmScope(row: VerificationTask) {
  if (row.type && !['Backup','Restore','Replica'].includes(row.type)) return 'other'
  const {category} = vbrKind({platformName:row.platformType, type:row.objectType, viType:undefined})
  if (['vbr-vms','vbr-aws-ec2','vbr-azure-vm','vbr-google-instance'].includes(category)) return category
  if (category !== 'vbr-other' || row.objectType) return 'other'
  return row.type && row.platformType && vmPlatforms.has(row.platformType) ? 'vbr-vms' : 'unknown'
}

function successful(row: VerificationTask) {
  if (row.result?.isCanceled || (row.state && row.state !== 'Stopped')) return false
  if (row.status && row.status !== 'Success') return false
  return row.result?.result ? row.result.result === 'Success' : row.status === 'Success'
}

async function collection<T extends {id:string}>(read:VbrReader, path:string, schema:z.ZodType<T>, budget:number) {
  try {
    return await readOperationsCollection(read, path, schema, budget, row => row.id, true)
  } catch (error) {
    if (error instanceof TopologyRequestError && [401,403].includes(error.status)) throw error
    return {data:[] as T[], available:false, complete:false}
  }
}

function sessionCategory(session:Session) {
  switch (session.sessionType) {
    case 'RestoreVm': return cloudProvider(session.platformName)
      ? vbrKind({platformName:session.platformName,type:'VM',viType:undefined}).category : 'vbr-vms'
    case 'CloudDirectorVmRestore': case 'CloudDirectorVAppRestore': return 'vbr-vms'
    case 'EndpointRestore': case 'RestoreAgentVolumes': case 'RestoreRecoveryApplianceVolumes': return 'vbr-computers'
    case 'NasRestore': case 'FileInstantRecovery': case 'FileInstantRecoveryMigration':
    case 'UnstructuredDataBrowse': case 'UnstructuredDownloadMeta': return 'vbr-unstructured'
    case 'EntraIdRestore': case 'EntraIdRestoreFromCopy': return 'vbr-entra'
    case 'ApplicationLevelRestore': case 'AdForestRestore': return 'vbr-applications'
  }
  const {category} = vbrKind({platformName:session.platformName, type:undefined, viType:undefined})
  if (category !== 'vbr-other') return category
  if (['VMware','HyperV','CloudDirector','Nutanix','Proxmox'].includes(session.platformName ?? '')) return 'vbr-vms'
}

async function recoverySessions(read:VbrReader, window:ReturnType<typeof historyWindow>, sourceKey:string|undefined,
  column:'CreationTime'|'EndTime') {
  const rows = new Map<string,RecoveryEvidenceRow>()
  const before = new Date(window.end + 1).toISOString()
  let skip = 0, complete = true
  let mode:Awaited<ReturnType<typeof readRecoveryHistoryPage>>['mode']|undefined
  // Keep page offsets pinned to the same endpoint/revision and bound legacy scans of ordinary jobs.
  const pageBudget = 8
  try {
    for (let pageIndex = 0; pageIndex < pageBudget; pageIndex++) {
      const page = await readRecoveryHistoryPage(read,{skip,mode},before,{column,after:window.after})
      if (page.malformed) complete = false
      for (const session of page.history) {
        // A finished restore may be visible in either feed. A server that ignores
        // the EndTime filter may also return open sessions in its completion feed.
        if (column === 'EndTime' && !session.endTime) continue
        const at = Date.parse(session.endTime || session.creationTime || '')
        if (!validId(session.id) || !Number.isFinite(at)) {
          complete = false
          continue
        }
        if (at < window.start || at > window.end) continue
        if (rows.has(session.id)) { complete = false; continue }
        const status = session.endTime || session.state === 'Stopped' || session.result?.isCanceled
          ? recordStatus(session) : session.state || 'Not reported'
        rows.set(session.id,{id:'recovery:' + session.id, source:'vbr', kind:'recovery-session', name:session.name?.trim() || session.id,
          sessionType:session.sessionType, status, at:new Date(at).toISOString(),
          category:sessionCategory(session), href:sessionHref(recoveryCenterPath,session.id,sourceKey)})
      }
      if (page.nextSkip === null) return {rows,complete}
      skip = page.nextSkip
      mode = page.mode
    }
  } catch (error) {
    if (error instanceof TopologyRequestError && [401,403].includes(error.status)) throw error
  }
  return {rows,complete:false}
}

async function loadSureBackupEvidence(read:VbrReader, window:ReturnType<typeof historyWindow>):Promise<RecoveryEvidence> {
  const query = new URLSearchParams({orderColumn:'EndTime', orderAsc:'false', endedAfterFilter:window.after,
    endedBeforeFilter:new Date(window.end + 1).toISOString()})
  // The task feed includes VMs that have finished inside a still-running job.
  const [tasks, sessions] = await Promise.all([
    collection(read, '/api/v1/taskSessions?sessionTypeFilter=SureBackup&' + query, task, 2000),
    collection(read, '/api/v1/sessions?typeFilter=SureBackup&' + query, investigationSessionSchema, 200),
  ])
  const warnings = new Set<string>()
  if (!tasks.complete || !sessions.complete) warnings.add(historyGap)
  const rows = new Map<string,RecoveryEvidenceRow>()
  const unresolved = new Map<string, VerificationTask[]>()
  const seenParents = new Set<string>()
  function inspect(row:VerificationTask, sessionId:string) {
    if (!successful(row)) return
    const scope = vmScope(row)
    if (scope === 'other') return
    const ended = Date.parse(row.endTime || '')
    if (!validId(row.id) || !Number.isFinite(ended)) {
      warnings.add(taskGap)
      return
    }
    if (ended < window.start || ended > window.end) return
    const name = row.name?.trim()
    if (scope === 'unknown' || !name) {
      if (validId(row.restorePointId)) {
        const tasksAtPoint = unresolved.get(row.restorePointId) ?? []
        tasksAtPoint.push(row)
        unresolved.set(row.restorePointId,tasksAtPoint)
      } else warnings.add(taskGap)
      return
    }
    rows.set(row.id,{id:row.id, source:'vbr', kind:'vm-verified', name, at:new Date(ended).toISOString(),
      category:scope, href:'/vbr/sessions/' + sessionId})
  }
  for (const row of tasks.data) {
    if (row.sessionType !== 'SureBackup') continue
    if (!validId(row.sessionId)) { warnings.add(taskGap); continue }
    if (row.type !== 'Antivirus') seenParents.add(row.sessionId)
    inspect(row,row.sessionId)
  }

  // Some server revisions expose task details only under the owning session.
  const missing = sessions.data.filter(s => {
    if (s.sessionType !== 'SureBackup' || seenParents.has(s.id)) return false
    const ended = Date.parse(s.endTime ?? '')
    if (!validId(s.id) || !Number.isFinite(ended)) { warnings.add(historyGap); return false }
    return ended >= window.start && ended <= window.end
  })
  const parentLimit = 24
  if (missing.length > parentLimit) warnings.add(historyGap)
  for (let start = 0; start < Math.min(parentLimit,missing.length); start += 4) {
    await Promise.all(missing.slice(start, start+4).map(async session => {
      const children = await collection(read, '/api/v1/sessions/' + session.id + '/taskSessions', task, 200)
      if (!children.complete) warnings.add(historyGap)
      const verifiedChildren = children.data.filter(row => row.sessionId === session.id && (!row.sessionType || row.sessionType === 'SureBackup'))
      if (!verifiedChildren.length || verifiedChildren.length !== children.data.length) warnings.add(taskGap)
      for (const row of verifiedChildren) inspect(row,session.id)
    }))
  }
  // A native restore-point ID can supply a missing VM discriminator and name.
  // Never join a task to inventory by display name or its parent job's platform.
  const pointIds = [...unresolved.keys()]
  const pointLimit = 16
  if (pointIds.length > pointLimit) warnings.add(taskGap)
  for (let start = 0; start < Math.min(pointLimit,pointIds.length); start += 4) {
    await Promise.all(pointIds.slice(start,start+4).map(async id => {
      try {
        const linked = point.parse(await read('/api/v1/restorePoints/' + id))
        if (linked.id.toLowerCase() !== id) { warnings.add(taskGap); return }
        for (const child of unresolved.get(id) ?? []) {
          inspect({...child, platformType:linked.platformName, name:linked.name, restorePointId:undefined}, child.sessionId!)
        }
      } catch (error) {
        if (error instanceof TopologyRequestError && [401,403].includes(error.status)) throw error
        warnings.add(taskGap)
      }
    }))
  }
  return {rows:[...rows.values()], complete:warnings.size === 0, warnings:[...warnings]}
}

async function loadRestoreEvidence(read:VbrReader, window:ReturnType<typeof historyWindow>, sourceKey?:string):Promise<RecoveryEvidence> {
  const [started,finished] = await Promise.all([
    recoverySessions(read,window,sourceKey,'CreationTime'),
    recoverySessions(read,window,sourceKey,'EndTime'),
  ])
  // A session can finish between the two history queries. Prefer its native completion.
  const rows = new Map([...started.rows, ...finished.rows])
  const complete = started.complete && finished.complete
  return {rows:[...rows.values()],complete,warnings:complete ? [] : [recoveryGap]}
}

async function permitted(work:Promise<RecoveryEvidence>) {
  try { return await work }
  catch (error) {
    if (error instanceof TopologyRequestError && error.status === 403) return undefined
    throw error
  }
}

export async function loadVbrRecoveryEvidence(read:VbrReader, days:HistoryDays, now = new Date(), sourceKey?:string):Promise<RecoveryEvidence> {
  const window = historyWindow(days,now)
  const [verification,recovery] = await Promise.all([
    permitted(loadSureBackupEvidence(read,window)),
    permitted(loadRestoreEvidence(read,window,sourceKey)),
  ])
  if (!verification && !recovery) throw new TopologyRequestError('Your VBR account cannot read the required backup records.',403)
  const rows = [...verification?.rows ?? [], ...recovery?.rows ?? []].sort((a,b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  const warnings = [...verification?.warnings ?? [historyGap], ...recovery?.warnings ?? [recoveryGap]]
  return {rows,complete:warnings.length === 0,warnings}
}
