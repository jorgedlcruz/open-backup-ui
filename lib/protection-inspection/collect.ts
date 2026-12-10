// Open Backup UI v1.5.0
import { z } from 'zod'
import { belongsToScopedTaskList, investigationSessionSchema, isAzureVmBackupTask, recordStatus, taskSchema, uuid, validId, type Session } from '../investigation/model'
import { readOperationsCollection } from '../operations/load'
import { isProtectionSession, jobSchema, type Collection } from '../operations/model'
import { readVbrObjectInventory } from '../overview/inventory-cache'
import { protectedDataCache } from '../protected-data/cache'
import { cloudProvider, protectedType } from '../protected-data/cloud-types'
import { backupKey, backupSchema, type ObjectRecord } from '../protected-data/model'
import { readObjectRestorePointWindow } from '../restore-points/cached-collection'
import { knownSize, type RestorePoint } from '../restore-points/model'
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import type { VbrReader, VbrRevision } from '../server/vbr-read'
import { TopologyRequestError } from '../topology/load'
import { markInspectionDayIncomplete, type InspectionDays, type InspectionEvent, type InspectionJob, type InspectionMode, type InspectionRow, type InspectionSnapshot } from './model'
import { readInspectionHistory } from './history'
import { inspectionObjectType } from './object-type'
import { readPolicyNames, type PolicyNameContext } from './policy-names'
import { readAzureSessionMembership } from './azure-session-membership'

const nativeTask = taskSchema.extend({
  backupObjectId: z.string().nullish(), jobId: z.string().nullish(), jobName: z.string().nullish(), platformId: z.string().nullish(),
})
type NativeTask = z.infer<typeof nativeTask>
export type InspectionInputs = { scope: string; source: string; revision: VbrRevision; signal: AbortSignal; refresh?: boolean; now?: Date; rowId?: string;
  inventoryContext?: PolicyNameContext }
type Window = { start: number; end: number }

type RunHistory = Collection<Session> & { fetchedAt: string }
type TaskHistory = Collection<NativeTask> & { fetchedAt: string }
const processCache = globalThis as typeof globalThis & {
  protectionInspectionRuns?: SearchCache<RunHistory>
  protectionInspectionTaskHistory?: SearchCache<TaskHistory>
}
const runCache = processCache.protectionInspectionRuns ??= new SearchCache<RunHistory>(Date.now, 6, cacheRefreshMs)
const taskCache = processCache.protectionInspectionTaskHistory ??= new SearchCache<TaskHistory>(Date.now, 6, cacheRefreshMs)

const uid = (value?: string | null) => validId(value) ? value.toLowerCase() : undefined
const noData = <T>(): Collection<T> => ({ data: [], complete: false, available: false })
const size = (bytes?: number | null) => knownSize(bytes) ?? undefined
function linkRun(sessionId?: string, jobId?: string) {
  if (!sessionId) return
  return jobId ? `/vbr/jobs/${jobId}?session=${sessionId}` : `/vbr/sessions/${sessionId}`
}
function recordOutcome(record: Session | NativeTask): InspectionEvent['status'] {
  const status = recordStatus(record)
  if (status === 'Success' || status === 'Succeeded') return 'success'
  if (status === 'Warning') return 'warning'
  if (status === 'Failed') return 'failed'
  if (['Working','Running','Starting','Stopping','Postprocessing','WaitingSlot','WaitingRepository'].includes(status)) return 'running'
  return 'other'
}
function dateInWindow(value: string | null | undefined, period: Window) {
  const stamp = Date.parse(value || '')
  return Number.isFinite(stamp) && stamp >= period.start && stamp <= period.end ? new Date(stamp).toISOString() : undefined
}
function includeJob(row: InspectionRow, job?: InspectionJob) {
  if (job && !row.jobs.some(item => item.id === job.id)) row.jobs.push(job)
}
function inspectionSession(type?: string | null) {
  return isProtectionSession({ sessionType: type }) || type === 'CdpPolicy' || type === 'PlatformBackupArchiveJob'
}

async function objectPoints(read: (path: string) => Promise<unknown>, scope: string, id: string, period: Window, refresh: boolean, observe: (stamp?: string) => void) {
  // The existing object-scoped point cache also serves Protected Data drilldowns.
  // Stop paging once a verified newest-first page crosses the UTC window.
  let depth = 200
  while (true) {
    const page = await readObjectRestorePointWindow(read, scope, id, { pointLimit: depth, refresh: refresh && depth === 200, range: period })
    observe(page.pointsFetchedAt)
    let previous = Infinity, ordered = true, validDates = true
    for (const point of page.data) {
      const stamp = Date.parse(point.creationTime || '')
      if (!Number.isFinite(stamp)) validDates = false
      if (stamp > previous) ordered = false
      previous = stamp
    }
    const covered = !page.hasMorePoints || (ordered && validDates && previous < period.start)
    if (covered || !page.complete || depth >= 5000) {
      return { data: page.data.filter(point => !!dateInWindow(point.creationTime, period)), complete: page.complete && covered && validDates, available: true }
    }
    depth = Math.min(depth * 2, 5000)
  }
}

export async function collectInspection(raw: VbrReader, mode: InspectionMode, days: InspectionDays, input: InspectionInputs): Promise<InspectionSnapshot> {
  const now = input.now ?? new Date()
  const period = { start: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days + 1), end: now.getTime() }
  const query = new URLSearchParams({ orderColumn: 'CreationTime', orderAsc: 'false',
    createdAfterFilter: new Date(period.start - 1).toISOString(), createdBeforeFilter: new Date(period.end + 1).toISOString() })
  const deadline = AbortSignal.timeout(45_000)
  const signal = AbortSignal.any([input.signal, deadline])
  const read = (path: string) => { signal.throwIfAborted(); return raw(path, input.revision, signal) }
  const warnings = new Set<string>()
  let oldestObservation = now.getTime()
  function observe(stamp?: string) {
    const value = Date.parse(stamp || '')
    if (Number.isFinite(value)) oldestObservation = Math.min(oldestObservation, value)
  }
  function handleReadError(error: unknown) {
    input.signal.throwIfAborted()
    if (error instanceof TopologyRequestError && error.status === 401) throw error
  }
  async function optional<T>(label: string, work: Promise<Collection<T>>): Promise<Collection<T>> {
    try {
      const value = await work
      if (!value.complete) warnings.add(`${label} is partial. Only returned records are shown.`)
      return value
    } catch (error) {
      handleReadError(error)
      warnings.add(error instanceof TopologyRequestError && error.status === 403
        ? `The connected account cannot read ${label.toLowerCase()}.`
        : `${label} is unavailable.`)
      return noData()
    }
  }
  const objectMode = mode !== 'jobs'
  async function inventory() {
    const snapshot = await readVbrObjectInventory((path) => read(path), input.source, input.scope, signal,
      !!input.refresh, protectedDataCache.peek(input.scope))
    observe(snapshot.previousInventoryAt || snapshot.fetchedAt)
    const data = mode === 'points' && input.rowId ? snapshot.data.filter(object => object.id === input.rowId) : snapshot.data
    const parents = new Map(snapshot.backups.data.map(backup => [backup.id, backup]))
    return { data: data.map(object => {
      const parentId = snapshot.backupLinks?.[backupKey(object)] || object.backupId
      const linked = parents.get(parentId || '')
      return object.jobId || !linked?.jobId ? object : { ...object, jobId: linked.jobId }
    }), available: true, complete: snapshot.objectsComplete && !snapshot.previousInventoryAt }
  }
  const objectsPromise = objectMode ? optional('Protected Data inventory', inventory()) : Promise.resolve(noData<ObjectRecord>())
  const historyKey = JSON.stringify([input.scope, input.revision, days, now.toISOString().slice(0, 10)])
  async function sessionHistory() {
    const history = await runCache.read(historyKey, async () => ({
      ...await readInspectionHistory(read, '/api/v1/sessions?' + query, investigationSessionSchema, signal),
      fetchedAt: now.toISOString(),
    }), input.signal, input.refresh)
    observe(history.fetchedAt)
    return history
  }
  async function taskHistory() {
    const history = await taskCache.read(historyKey, async () => ({
      ...await readInspectionHistory(read, '/api/v1/taskSessions?' + query, nativeTask, signal),
      fetchedAt: now.toISOString(),
    }), input.signal, input.refresh)
    observe(history.fetchedAt)
    return history
  }
  const pointsByObject = new Map<string, Collection<RestorePoint>>()
  async function loadPoints() {
    if (!objectMode) return
    const objects = await objectsPromise
    const ids = [...new Set(objects.data.map(object => object.id))]
    let index = 0, totalPoints = 0
    const scope = input.scope + '/' + input.revision
    await Promise.all(Array.from({ length: Math.min(5, ids.length) }, async () => {
      while (index < ids.length && !signal.aborted && totalPoints < 60_000) {
        const id = ids[index++]
        const points = await optional('Object restore-point history', objectPoints(read, scope, id, period, !!input.refresh, observe))
        pointsByObject.set(id, points)
        totalPoints += points.data.length
      }
    }))
    if (index < ids.length) warnings.add('Some workloads exceeded the restore-point collection budget. Their missing evidence is marked unknown.')
  }
  const runsPromise = optional('Job session history', sessionHistory())
  const tasksPromise = mode === 'tasks'
    ? optional('Object session history', taskHistory())
    : Promise.resolve(noData<NativeTask>())
  async function azureTaskMembership() {
    if (mode !== 'tasks') return { parents: new Map<string, Session>(), pending: false }
    const [runs, tasks] = await Promise.all([runsPromise, tasksPromise])
    return readAzureSessionMembership(raw, runs.data, tasks.data, { ...input, signal, now, days })
  }
  // Managed agent runs report one internal AgentManagement session per computer.
  // The parent run's task collection is VBR's explicit link to the public job.
  async function agentTaskMembership() {
    const members = new Map<string, { task: NativeTask; parent?: Session }>()
    const gaps: Session[] = []
    if (mode !== 'tasks') return { members, gaps }
    const parents = (await runsPromise).data.filter(run => run.sessionType === 'AgentBackup' && validId(run.id))
    let index = 0, count = 0
    await Promise.all(Array.from({ length: Math.min(3, parents.length) }, async () => {
      while (!signal.aborted && index < Math.min(parents.length, 256) && count < 60_000) {
        const parent = parents[index++]
        const page = await optional('Agent backup workload sessions', readOperationsCollection(read,
          '/api/v1/sessions/' + parent.id + '/taskSessions', nativeTask, 5000))
        if (!page.complete) gaps.push(parent)
        count += page.data.length
        for (const task of page.data) {
          if (task.type !== 'Backup' || !belongsToScopedTaskList(parent, task)) continue
          const previous = members.get(task.id)
          if (!previous) members.set(task.id, { task, parent })
          else if (previous.parent?.id !== parent.id) previous.parent = undefined
        }
      }
    }))
    if (index < parents.length) {
      gaps.push(...parents.slice(index))
      warnings.add('Some agent backup runs exceeded the workload session collection budget.')
    }
    return { members, gaps }
  }
  async function cloudJobs(): Promise<InspectionJob[]> {
    const context = input.inventoryContext
    if (input.revision !== '1.3-rev3' || !context?.serverCredentials) return []
    const hasCloud = objectMode
      ? (await objectsPromise).data.some(object => cloudProvider(object.platformName))
      : (await runsPromise).data.some(run => cloudProvider(run.platformName) || run.sessionType?.startsWith('Platform'))
    if (!hasCloud || signal.aborted) return []
    try {
      return await readPolicyNames(context, input.scope, signal, input.refresh)
    } catch {
      input.signal.throwIfAborted()
      return []
    }
  }
  const [jobs, runs, objects, backups, tasks, policies, agentTasks, azureMembership] = await Promise.all([
    optional('Job inventory', readOperationsCollection(read, '/api/v1/jobs/states', jobSchema)),
    runsPromise,
    objectsPromise,
    objectMode ? optional('Backup inventory', readOperationsCollection(read, '/api/v1/backups', backupSchema)) : Promise.resolve(noData<z.infer<typeof backupSchema>>()),
    tasksPromise, cloudJobs(), agentTaskMembership(), azureTaskMembership(), loadPoints(),
  ])
  input.signal.throwIfAborted()
  if (deadline.aborted) warnings.add('The source exceeded the inspection time budget. Missing evidence is marked unknown.')
  // A retained copy can still refer to a job that no longer appears in job states.
  // Resolve labels once by exact ID so bare references never overwrite named ones.
  const jobNames = new Map<string, string>()
  function rememberJobName(id?: string | null, name?: string | null) {
    const key = uid(id), label = name?.trim()
    if (key && label && !uuid.test(label) && !jobNames.has(key)) jobNames.set(key, label)
  }
  for (const job of jobs.data) rememberJobName(job.id, job.name)
  // For a cloud backup, the policy's VBR ID is its reported jobId. Its backup
  // name and native object label can both be an account number instead.
  for (const policy of policies) rememberJobName(policy.id, policy.name)
  for (const object of objects.data) {
    if (!cloudProvider(object.platformName)) rememberJobName(object.jobId, object.jobName)
  }
  for (const task of tasks.data) rememberJobName(task.jobId, task.jobName)
  for (const run of runs.data) {
    if (inspectionSession(run.sessionType) || run.sessionType === 'SureBackup') rememberJobName(run.jobId, run.name)
  }
  const runInfo = new Map(runs.data.map(run => [run.id, run]))
  const backupInfo = new Map(backups.data.map(backup => [backup.id, backup]))
  function jobRef(id?: string | null): InspectionJob | undefined {
    const key = uid(id)
    return key ? { id: key, name: jobNames.get(key) ?? 'Unknown job' } : undefined
  }
  const rows = new Map<string, InspectionRow>()
  const unassignedTasks = new Map<string, { event: InspectionEvent; candidateIds: string[] }>()
  let inventoryComplete = mode === 'jobs' ? jobs.complete && runs.complete : objects.complete
  if (mode === 'jobs') {
    const createJob = (job: InspectionJob, type?: string | null): InspectionRow => ({
      ...job, type: type || 'Not reported', href: '/vbr/jobs/' + job.id, jobs: [job], events: [], complete: runs.complete,
    })
    for (const native of jobs.data) {
      const job = jobRef(native.id)
      if (job) rows.set(job.id, createJob(job, native.type))
      else inventoryComplete = false
    }
    for (const run of runs.data) {
      if (!run.sessionType) {
        const affected = rows.get(uid(run.jobId) || '')
        if (affected) affected.complete = false
        continue
      }
      if (!inspectionSession(run.sessionType) && run.sessionType !== 'SureBackup') continue
      const job = jobRef(run.jobId)
      if (!job) { inventoryComplete = false; warnings.add('Some runs have no reported job ID and could not be grouped.'); continue }
      const row = rows.get(job.id) ?? createJob(job, run.sessionType)
      rows.set(job.id, row)
      const at = dateInWindow(run.creationTime, period)
      if (!uid(run.id)) { row.complete = false; continue }
      if (!at) { if (!Number.isFinite(Date.parse(run.creationTime || ''))) row.complete = false; continue }
      row.events.push({ id: run.id, at, status: recordOutcome(run), sessionId: run.id, jobId: job.id, jobName: jobNames.get(job.id),
        href: linkRun(run.id, job.id), kind: run.sessionType || undefined, sizeBytes: size(run.progress?.processedSize), sizeKind: 'processed' })
    }
  } else {
    const byPoint = new Map<string, Set<string>>()
    const jobsByPoint = new Map<string, Set<string>>()
    const byName = new Map<string, Set<string>>()
    const agentNames = new Map<string, Set<string>>()
    const azureVmNames = new Map<string, Set<string>>()
    const azurePlatformIds = new Map<string, Set<string>>()
    const refsByObject = new Map<string, Set<string>>()
    const uncertainMemberships = new Set<string>()
    const copyJobs = new Map<string, InspectionJob>()
    function index(index: Map<string, Set<string>>, key: string, id: string) {
      let ids = index.get(key)
      if (!ids) index.set(key, ids = new Set())
      ids.add(id)
    }
    for (const object of objects.data) {
      const id = object.id, name = object.name || id
      const backup = backupInfo.get(object.backupId || '')
      const type = inspectionObjectType(object, backup)
      let row = rows.get(id)
      if (!row) {
        row = { id, name, type, href: '/vbr/protected-data/restore-points?' + new URLSearchParams({ objectId: id, name }),
          jobs: [], events: [], complete: mode === 'points' ? !!pointsByObject.get(id)?.complete : tasks.complete }
        rows.set(id, row)
      } else if (row.type === 'Directory' && type.endsWith('agent computer')) {
        row.type = type
      }
      if (object.name) index(byName, object.name, id)
      if (object.name && protectedType(object) === 'Azure_VM') {
        index(azureVmNames, object.name.toLowerCase(), id)
        const platformId = uid(object.platformId)
        if (platformId) index(azurePlatformIds, id, platformId)
      }
      if (object.name && (!object.platformName || /^(Windows|Linux)Physical/.test(object.platformName))) {
        index(agentNames, object.name.toLowerCase(), id)
      }
      if (object.objectId) index(refsByObject, id, object.objectId)
      const declared = jobRef(object.jobId)
      if (!declared && !uid(backup?.jobId) && backup?.jobType !== 'StorageSnapshot') uncertainMemberships.add(id)
      if (declared && object.backupId) copyJobs.set(backupKey(object), declared)
      includeJob(row, declared)
      includeJob(row, jobRef(backup?.jobId))
    }
    for (const ids of byName.values()) {
      if (ids.size < 2) continue
      for (const id of ids) {
        const refs = refsByObject.get(id)
        if (refs?.size === 1) rows.get(id)!.objectRef = [...refs][0]
      }
    }
    for (const [id, points] of pointsByObject) {
      const row = rows.get(id)!
      for (const point of points.data) {
        const pointId = uid(point.id), sessionId = uid(point.sessionId)
        if (pointId) index(byPoint, pointId, id)
        const run = runInfo.get(sessionId || '')
        const runJob = run?.sessionType === 'AgentManagement' ? undefined : jobRef(run?.jobId)
        const job = runJob || jobRef(backupInfo.get(point.backupId.toLowerCase())?.jobId) || copyJobs.get(id + '|' + point.backupId.toLowerCase())
        if (job && pointId) index(jobsByPoint, pointId, job.id)
        includeJob(row, job)
        if (mode !== 'points') continue
        const params = new URLSearchParams({ objectId: id, name: row.name, pointId: point.id })
        if (uid(point.backupId)) params.set('backupId', point.backupId.toLowerCase())
        row.events.push({ id: point.id, at: new Date(point.creationTime!).toISOString(), status: 'retained',
          sessionId, jobId: job?.id, jobName: job && jobNames.get(job.id), href: linkRun(sessionId, runJob?.id), pointHref: pointId ? '/vbr/protected-data/restore-points?' + params : undefined,
          kind: point.type || undefined, sizeBytes: size(point.originalSize), sizeKind: 'original' })
      }
    }
    if (mode === 'tasks') {
      let ambiguous = 0, unlinked = 0, unclassified = 0
      const uncertainDatesByJob = new Map<string | undefined, Set<string | undefined>>()
      for (const gap of agentTasks.gaps) {
        const jobId = uid(gap.jobId)
        if (!jobId) continue
        const dates = uncertainDatesByJob.get(jobId) ?? new Set()
        const start = Date.parse(gap.creationTime || '')
        const end = Date.parse(gap.endTime || '')
        if (!Number.isFinite(start)) dates.add(undefined)
        else {
          const dayMs = 86_400_000
          const first = Math.max(Math.floor(start / dayMs) * dayMs, period.start)
          const last = Number.isFinite(end) && end >= start ? Math.min(end, period.end) : period.end
          for (let time = first; time <= last; time += dayMs) dates.add(new Date(time).toISOString().slice(0, 10))
        }
        uncertainDatesByJob.set(jobId, dates)
      }
      const taskRecords = new Map(tasks.data.map(task => [task.id, task]))
      for (const { task } of agentTasks.members.values()) taskRecords.set(task.id, task)
      for (const task of taskRecords.values()) {
        const sessionId = uid(task.sessionId), run = runInfo.get(sessionId || '')
        const agentParent = agentTasks.members.get(task.id)?.parent
        const sessionType = task.sessionType || run?.sessionType || agentParent?.sessionType
        const agentChild = sessionType === 'AgentManagement' && task.type === 'Backup'
        const azureChild = isAzureVmBackupTask(task)
        const scopedParent = agentParent ?? azureMembership.parents.get(task.id)
        if ((sessionType && !inspectionSession(sessionType) && !agentChild) || (task.type && !['Backup','Replica','Cdp'].includes(task.type))) continue
        const at = dateInWindow(task.creationTime, period)
        if (!at && Number.isFinite(Date.parse(task.creationTime || ''))) continue
        const pointId = uid(task.restorePointId) ?? ''
        const pointJobs = jobsByPoint.get(pointId)
        const pointJob = pointJobs?.size === 1 ? jobRef([...pointJobs][0]) : undefined
        const job = scopedParent ? jobRef(scopedParent.jobId) : agentChild ? pointJob : jobRef(run?.jobId) || jobRef(task.jobId)
        const jobSessionId = scopedParent?.id || (!agentChild && !azureChild && job ? sessionId : undefined)
        const detailSessionId = azureChild && scopedParent ? scopedParent.id : sessionId
        const event: InspectionEvent | undefined = at && uid(task.id) ? {
          id: task.id, at, status: recordOutcome(task), taskId: task.id, sessionId, jobSessionId, jobId: job?.id, jobName: job && jobNames.get(job.id),
          href: detailSessionId ? `/vbr/sessions/${detailSessionId}?task=${task.id}` : undefined,
          kind: (azureChild && scopedParent?.sessionType) || task.type || undefined,
          sizeBytes: size(task.progress?.processedSize), sizeKind: 'processed',
        } : undefined
        const direct = uid(task.backupObjectId)
        const exactPoint = byPoint.get(pointId)
        const name = task.name || ''
        const matchingNames = azureChild ? azureVmNames.get(name.toLowerCase()) :
          agentChild || agentParent ? agentNames.get(name.toLowerCase()) : byName.get(name)
        // The Azure platform ID identifies the provider, not an individual VM.
        const platformId = azureChild ? uid(task.platformId) : undefined
        const names = [...(matchingNames ?? [])].filter(id => !platformId || !azurePlatformIds.has(id) || azurePlatformIds.get(id)!.has(platformId))
        const jobMatches = job ? names.filter(id => rows.get(id)!.jobs.some(owner => owner.id === job.id)) : []
        // VBR can list a same-name VM from a storage snapshot and a different
        // VM in the actual backup job. Only a verified job membership can win,
        // and a copy with missing parent metadata keeps the match ambiguous.
        const namedCandidates = job ? names.filter(id => jobMatches.includes(id) || uncertainMemberships.has(id) ||
          (!jobMatches.length && !rows.get(id)!.jobs.length)) : names
        const conflict = !!direct && !!exactPoint && !exactPoint.has(direct)
        const candidates = direct ? [direct, ...(conflict ? exactPoint! : [])].filter(id => rows.has(id)) :
          exactPoint ? [...exactPoint] : namedCandidates
        const canAttribute = !conflict && candidates.length === 1 && (direct || exactPoint || (objects.complete && jobMatches.length === 1))
        if (!sessionType || !task.type || !canAttribute) {
          if (!sessionType || !task.type) unclassified++
          else if (conflict || candidates.length > 1) ambiguous++
          else unlinked++
          for (const candidate of candidates) markInspectionDayIncomplete(rows.get(candidate)!, at)
          if (event && sessionId && sessionType && task.type && candidates.length) {
            unassignedTasks.set(event.id, { event, candidateIds: [...new Set(candidates)].sort() })
          }
          // A renamed or deleted task subject can be absent from current inventory.
          // Scope this gap to its parent job and UTC day when either is known.
          if (!candidates.length && !direct && (job || !task.name)) {
            const dates = uncertainDatesByJob.get(job?.id) ?? new Set()
            dates.add(at?.slice(0, 10))
            uncertainDatesByJob.set(job?.id, dates)
          }
          continue
        }
        const row = rows.get(candidates[0])!
        if (!event) { markInspectionDayIncomplete(row, at); continue }
        includeJob(row, job)
        row.events.push(event)
      }
      if (ambiguous || unlinked || unclassified || agentTasks.gaps.length) {
        inventoryComplete = false
        for (const row of rows.values()) {
          const scopes = !row.jobs.length && uncertainMemberships.has(row.id) ? uncertainDatesByJob.keys() :
            [undefined, ...row.jobs.map(job => job.id)]
          for (const scope of scopes) {
            for (const day of uncertainDatesByJob.get(scope) ?? []) markInspectionDayIncomplete(row, day)
          }
        }
        if (ambiguous) warnings.add(`${ambiguous} object sessions have multiple or conflicting workload matches.`)
        if (unlinked) warnings.add(`${unlinked} object sessions have no verified link to a workload in the returned Protected Data inventory.`)
        if (unclassified) warnings.add(`${unclassified} task records lack a reported activity type.`)
      }
    }
  }
  return { mode, days, asOf: now.toISOString(), evidenceFrom: new Date(oldestObservation).toISOString(),
    inventoryComplete, warnings: [...warnings], rows: [...rows.values()],
    ...(azureMembership.pending ? { azureMembershipPending: true } : {}),
    ...(unassignedTasks.size ? { unassignedTasks: [...unassignedTasks.values()] } : {}) }
}
