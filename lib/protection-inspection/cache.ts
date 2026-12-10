// Open Backup UI v1.5.0
import { PARTIAL_CACHE_MS, SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import { isAbortedRead, isAuthorizationError } from '../recovery/catalog-cache'
import { TopologyRequestError } from '../topology/load'
import type { VbrReader } from '../server/vbr-read'
import { collectInspection, type InspectionInputs } from './collect'
import type { InspectionDays, InspectionMode, InspectionSnapshot } from './model'

type Cached = { complete: boolean; snapshot: InspectionSnapshot }
type ReadOptions = InspectionInputs & { background?: boolean }
type TaskReport = {
  scope: string
  needsProbe?: boolean
  latest?: Cached
  published?: InspectionSnapshot
  pending?: Promise<InspectionSnapshot>
  readAt: number
  continuing: boolean
  scheduled: boolean
}

export function inspectionSnapshotUsable(snapshot: InspectionSnapshot) {
  return snapshot.rows.length ? snapshot.rows.some(row => row.complete || row.events.length > 0) : snapshot.inventoryComplete
}

export function createTaskInspectionCache(clock = Date.now, interval = cacheRefreshMs, collect = collectInspection) {
  const reports = new Map<string, TaskReport>()
  async function get(read: VbrReader, days: InspectionDays, input: ReadOptions): Promise<InspectionSnapshot> {
    input.signal.throwIfAborted()
    const now = input.now ?? new Date(clock())
    const key = JSON.stringify([input.scope, input.revision, days, now.toISOString().slice(0, 10)])
    const entry: TaskReport = reports.get(key) ?? { scope: input.scope, readAt: 0, continuing: false, scheduled: false }
    const age = clock() - entry.readAt
    const ttl = interval()
    if (input.background) entry.scheduled = true
    if (!input.refresh && !input.background && entry.published) {
      const observationAge = now.getTime() - Date.parse(entry.published.evidenceFrom || entry.published.asOf)
      // Cover the scheduler tick after expiry. Longer refreshes may keep serving
      // their previous observation for one extra configured interval.
      const waitingForTick = entry.scheduled && observationAge >= ttl && observationAge < ttl + 2 * PARTIAL_CACHE_MS
      const updating = entry.pending || (entry.continuing && age < PARTIAL_CACHE_MS)
      if (observationAge < 2 * ttl && (updating || waitingForTick)) return entry.published
    }
    if (entry.pending) {
      try { return await entry.pending }
      catch (error) {
        input.signal.throwIfAborted()
        if (isAbortedRead(error)) return get(read, days, input)
        throw error
      }
    }
    const cached = entry.latest
    if (cached && !input.refresh && !input.background) {
      const observed = Date.parse(cached.snapshot.evidenceFrom || cached.snapshot.asOf)
      if (age < (cached.complete ? ttl : PARTIAL_CACHE_MS) && now.getTime() - observed < ttl) return cached.snapshot
    }
    reports.delete(key)
    reports.set(key, entry)
    let failedRead = false
    function revoke() {
      entry.published = undefined
      entry.latest = undefined
      entry.continuing = false
    }
    const checked: VbrReader = async (...args) => {
      try { return await read(...args) }
      catch (error) {
        failedRead = true
        if (isAuthorizationError(error)) revoke()
        throw error
      }
    }
    async function build() {
      if (entry.needsProbe) await checked('/api/v1/taskSessions?limit=1', input.revision, input.signal)
      return collect(checked, 'tasks', days, { ...input, refresh: entry.needsProbe || input.refresh, now })
    }
    const pending = build().then(snapshot => {
      input.signal.throwIfAborted()
      if (reports.get(key) !== entry) throw new TopologyRequestError('Inspection access changed during collection.', 403)
      entry.needsProbe = false
      const complete = inspectionSnapshotUsable(snapshot) && !snapshot.azureMembershipPending
      if (complete && !failedRead) entry.published = snapshot
      else if (entry.published) {
        // A newly returned inventory may revoke visibility without producing a 403.
        const visible = new Set(snapshot.rows.map(row => row.id))
        if (entry.published.rows.some(row => !visible.has(row.id))) entry.published = undefined
      }
      entry.latest = { snapshot, complete }
      entry.continuing = !!input.background && !!snapshot.azureMembershipPending
      entry.readAt = clock()
      return snapshot
    }).catch(error => {
      if (isAuthorizationError(error)) revoke()
      entry.continuing = false
      throw error
    }).finally(() => {
      entry.pending = undefined
      // Active reports must stay joinable, including when the saved-report limit is reached.
      for (const [id, stored] of reports) {
        if (reports.size <= 24) break
        if (!stored.pending) reports.delete(id)
      }
    })
    entry.pending = pending
    return pending
  }
  function invalidateScope(scope: string) {
    for (const [key, entry] of reports) {
      if (entry.scope === scope) reports.set(key, { scope, needsProbe: true, scheduled: entry.scheduled, readAt: 0, continuing: false })
    }
  }
  return Object.assign(get, { invalidateScope })
}

const processCache = globalThis as typeof globalThis & {
  protectionInspectionV2?: SearchCache<Cached>
  workloadInspectionReports?: ReturnType<typeof createTaskInspectionCache>
}
const cache = processCache.protectionInspectionV2 ??= new SearchCache<Cached>(Date.now, 24, cacheRefreshMs)
const readTaskReport = processCache.workloadInspectionReports ??= createTaskInspectionCache()
export const invalidateInspectionWorkloadScope = readTaskReport.invalidateScope

export async function readInspection(read: VbrReader, mode: InspectionMode, days: InspectionDays, input: ReadOptions) {
  if (mode === 'tasks') return readTaskReport(read, days, input)
  const now = input.now ?? new Date()
  // A UTC rollover changes the columns even if the configured TTL is several hours.
  const key = JSON.stringify([input.scope, input.revision, mode, days, now.toISOString().slice(0, 10)])
  input.signal.throwIfAborted()
  const ttl = cacheRefreshMs()
  function expired(entry?: Cached) {
    if (!entry) return false
    const observed = entry.snapshot.evidenceFrom || entry.snapshot.asOf
    return now.getTime() - Date.parse(observed) >= ttl
  }
  const full = cache.peek(key)
  if (full && !input.refresh && !expired(full)) return full.snapshot
  const rowId = mode === 'points' && !input.refresh ? input.rowId : undefined
  const target = rowId ? JSON.stringify([key, rowId]) : key
  const result = await cache.read(target, async () => {
    const snapshot = await collectInspection(read, mode, days, { ...input, now, rowId })
    // Retained-history gaps and ambiguous IDs do not improve on a 15-second
    // retry. Honor the configured interval for usable partial snapshots too.
    return { snapshot, complete: inspectionSnapshotUsable(snapshot) }
  }, input.signal, input.refresh || expired(cache.peek(target)))
  return result.snapshot
}
