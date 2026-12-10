// Open Backup UI v1.5.0
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import type { VbrReader } from '../server/vbr-read'
import { collectInspection, type InspectionInputs } from './collect'
import type { InspectionDays, InspectionMode, InspectionSnapshot } from './model'

type Cached = { complete: boolean; snapshot: InspectionSnapshot }
const processCache = globalThis as typeof globalThis & { protectionInspectionV2?: SearchCache<Cached> }
const cache = processCache.protectionInspectionV2 ??= new SearchCache<Cached>(Date.now, 24, cacheRefreshMs)

export async function readInspection(read: VbrReader, mode: InspectionMode, days: InspectionDays, input: InspectionInputs) {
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
    const usable = snapshot.rows.length ? snapshot.rows.some(row => row.complete || row.events.length > 0) : snapshot.inventoryComplete
    return { snapshot, complete: usable && !snapshot.azureMembershipPending }
  }, input.signal, input.refresh || expired(cache.peek(target)))
  return result.snapshot
}
