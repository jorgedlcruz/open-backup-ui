// Open Backup UI v1.5.0
import { belongsToScopedTaskList, isAzureVmBackupTask, isAzureVmPolicySession, taskSchema, validId, type Session, type Task } from '../investigation/model'
import { readOperationsCollection } from '../operations/load'
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import type { VbrReader, VbrRevision } from '../server/vbr-read'
import { TopologyRequestError } from '../topology/load'
import { azureMembershipMaxPasses } from './model'

type Options = { scope: string; revision: VbrRevision; signal: AbortSignal; refresh?: boolean; now?: Date; days?: number }
type Members = { complete: boolean; listed: boolean; pairs: [string, string][] }
type Sweep = { checked: Map<string, Members | null>; passes: number; touched: number; refresh: boolean }
const processCache = globalThis as typeof globalThis & {
  azureInspectionMembers?: SearchCache<Members>
  azureInspectionSweeps?: Map<string, Sweep>
}
const cache = processCache.azureInspectionMembers ??= new SearchCache<Members>(Date.now, 1800, cacheRefreshMs)
const sweeps = processCache.azureInspectionSweeps ??= new Map<string, Sweep>()
const clockTolerance = 1000
const pageBudget = 1200
const maxSweepParents = 1800
const pageLimit = new Error('Azure policy task page budget reached')

type Subject = {
  task: Task
  start: number
  end: number
  unchecked: number
  conflict: boolean
  parent?: Session
}

function firstStartingAt(subjects: Subject[], minimum: number) {
  let low = 0, high = subjects.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (subjects[middle].start < minimum) low = middle + 1
    else high = middle
  }
  return low
}

/** Only a returned task ID and backing session ID establish membership. Times limit the upstream reads. */
export async function readAzureSessionMembership(read: VbrReader, sessions: readonly Session[], tasks: readonly Task[], options: Options) {
  const confirmed = new Map<string, Session>()
  const byId = new Map<string, Subject>()
  for (const task of tasks) {
    if (!isAzureVmBackupTask(task) || !validId(task.id) || !validId(task.sessionId)) continue
    const previous = byId.get(task.id)
    if (previous) {
      if (previous.task.sessionId !== task.sessionId) previous.conflict = true
    } else {
      byId.set(task.id, { task, start: Date.parse(task.creationTime || ''), end: Date.parse(task.endTime || ''), unchecked: 0, conflict: false })
    }
  }
  if (!byId.size) return { parents: confirmed, pending: false }
  const backingSessions = new Map(sessions.map(run => [run.id, run]))
  for (const subject of byId.values()) {
    const backing = backingSessions.get(subject.task.sessionId!)
    if (!Number.isFinite(subject.start)) subject.start = Date.parse(backing?.creationTime || '')
    if (!(subject.end >= subject.start)) subject.end = Date.parse(backing?.endTime || '')
  }
  const sorted = [...byId.values()].filter(subject => Number.isFinite(subject.start)).sort((a, b) => a.start - b.start)
  const now = (options.now ?? new Date()).getTime()
  const candidates: { run: Session; subjects: Subject[]; key: string; start: number; duration: number; discrepancy: number }[] = []
  let comparisons = 0
  for (const run of sessions) {
    if (!isAzureVmPolicySession(run) || !validId(run.id)) continue
    const start = Date.parse(run.creationTime || '')
    let end = Date.parse(run.endTime || '')
    if (!Number.isFinite(start)) continue
    if (!(end >= start)) {
      if (!run.state || run.state === 'Stopped') continue
      end = now
    }
    const subjects: Subject[] = []
    let discrepancy = Infinity
    for (let i = firstStartingAt(sorted, start - clockTolerance); i < sorted.length && sorted[i].start <= end + clockTolerance; i++) {
      // Extremely overlapping or malformed histories must not consume unbounded CPU or prove a partial join.
      if (++comparisons > 200_000) return { parents: confirmed, pending: false }
      const subject = sorted[i]
      if (subject.end > end + clockTolerance) continue
      subjects.push(subject)
      subject.unchecked++
      if (subject.end >= subject.start) discrepancy = Math.min(discrepancy, Math.abs(end - subject.end) + Math.abs(start - subject.start))
    }
    if (subjects.length) candidates.push({ run, subjects, start, duration: end - start, discrepancy,
      key: JSON.stringify([options.scope, options.revision, run.id]) })
  }
  // Verify recent days first. Within a day, prefer intervals that fit the task over short empty policy polls.
  candidates.sort((a, b) => Math.floor(b.start / 86_400_000) - Math.floor(a.start / 86_400_000) ||
    a.discrepancy - b.discrepancy || b.duration - a.duration || b.start - a.start)
  const selected = candidates.slice(0, maxSweepParents)
  const sweepKey = JSON.stringify([options.scope, options.revision, options.days, new Date(now).toISOString().slice(0, 10)])
  const current = Date.now(), ttl = cacheRefreshMs()
  for (const [key, value] of sweeps) {
    if (current - value.touched >= ttl) sweeps.delete(key)
  }
  const previous = sweeps.get(sweepKey)
  const sweep: Sweep = previous ?? { checked: new Map(), passes: 0, touched: current, refresh: !!options.refresh }
  if (!previous) {
    sweeps.set(sweepKey, sweep)
    if (sweeps.size > 12) sweeps.delete(sweeps.keys().next().value!)
  }
  // Release lists outside the working set if the source changes between passes.
  const selectedIds = new Set(selected.map(({ run }) => run.id))
  for (const id of sweep.checked.keys()) if (!selectedIds.has(id)) sweep.checked.delete(id)
  sweep.touched = current
  sweep.passes++
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(32_000)])
  let index = 0, pages = 0
  async function inspect() {
    while (!signal.aborted && index < selected.length) {
      const candidate = selected[index++]
      const { run, key } = candidate
      if (sweep.checked.has(run.id)) continue
      let members = sweep.refresh ? undefined : cache.peek(key)
      if (!members && pages >= pageBudget) continue
      try {
        members ??= await cache.read(key, async () => {
          const page = await readOperationsCollection(async path => {
            signal.throwIfAborted()
            if (pages >= pageBudget) throw pageLimit
            pages++
            return read(path, options.revision, signal)
          }, '/api/v1/sessions/' + run.id + '/taskSessions', taskSchema, 1000)
          const pairs: [string, string][] = []
          for (const task of page.data) {
            if (isAzureVmBackupTask(task) && belongsToScopedTaskList(run, task) && validId(task.sessionId)) pairs.push([task.id, task.sessionId])
          }
          return { listed: page.complete, complete: page.complete && run.state === 'Stopped', pairs }
        }, signal, sweep.refresh)
      } catch (error) {
        if (error instanceof TopologyRequestError && error.status === 401) throw error
        // Retry unfinished work on a bounded continuation. A denied or invalid list
        // stays unverified for this sweep and does not trigger an automatic retry.
        if (!signal.aborted && error !== pageLimit) sweep.checked.set(run.id, null)
        continue
      }
      sweep.checked.set(run.id, members)
    }
  }
  await Promise.all(Array.from({ length: Math.min(5, selected.length) }, inspect))
  if (options.signal.aborted && options.signal.reason?.name !== 'TimeoutError') options.signal.throwIfAborted()
  // Replay previously verified lists even if this pass's deadline elapsed before
  // its workers reached them. Unread, denied or truncated alternatives stay unknown.
  for (const { run, subjects } of selected) {
    const members = sweep.checked.get(run.id)
    if (!members?.listed) continue
    for (const subject of subjects) subject.unchecked--
    for (const [taskId, backingId] of members.pairs) {
      const subject = byId.get(taskId)
      if (!subject) continue
      if (subject.task.sessionId !== backingId || (subject.parent && subject.parent.id !== run.id)) subject.conflict = true
      else subject.parent = run
    }
  }
  for (const [taskId, subject] of byId) {
    if (subject.parent && !subject.unchecked && !subject.conflict) confirmed.set(taskId, subject.parent)
  }
  const pending = sweep.passes < azureMembershipMaxPasses && selected.some(({ run }) => !sweep.checked.has(run.id))
  sweep.touched = Date.now()
  if (!pending && sweeps.get(sweepKey) === sweep) sweeps.delete(sweepKey)
  return { parents: confirmed, pending }
}
