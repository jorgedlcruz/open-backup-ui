// Open Backup UI v1.4.0
import type { LegacyReadRevision } from '../investigation/model'
import { cacheRefreshMs } from '../server/cache-settings'
import type { Snapshot } from './model'

type Entry = { value?: Snapshot; observedAt: number; base?: Promise<Snapshot>; recovery?: Promise<Snapshot> }

// Server memory only. Keys include the authenticated source and principal; no browser/shared HTTP caching.
export class ProtectedDataCache {
  private entries = new Map<string, Entry>()
  constructor(private clock = Date.now, private limit = 20, private interval = cacheRefreshMs) {}

  private snapshot(entry: Entry, expires = entry.observedAt + this.interval()): Snapshot {
    const cacheExpiresAt = new Date(expires).toISOString()
    if (entry.value!.cacheExpiresAt !== cacheExpiresAt) entry.value = { ...entry.value!, cacheExpiresAt }
    return entry.value!
  }

  peek(key: string): Snapshot | undefined {
    const entry = this.entries.get(key)
    if (!entry?.value) return undefined
    const expires = entry.observedAt + this.interval()
    return expires > this.clock() ? this.snapshot(entry, expires) : undefined
  }

  apiRevision(key: string): LegacyReadRevision | undefined {
    const revision = this.peek(key)?.apiRevision
    return revision === '1.3-rev0' || revision === '1.3-rev1' || revision === '1.3-rev2' ? revision : undefined
  }

  async read(key: string, load: () => Promise<Snapshot>, enrich: (base: Snapshot) => Promise<Snapshot>, options: { recovery: boolean; force?: boolean }) {
    let entry = this.entries.get(key)
    const previous = this.peek(key), previousObservedAt = entry?.observedAt ?? 0
    if (entry && !entry.base && (!previous || options.force)) {
      this.entries.delete(key)
      entry = undefined
    }
    if (!entry) {
      entry = { observedAt: 0 }
      this.entries.set(key, entry)
      while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!)
    }
    const current = entry
    if (!current.value) {
      current.base ??= load().then(value => {
        if (!value.objectsComplete && !value.data.length && previous?.data.length && previousObservedAt + this.interval() > this.clock()) {
          current.observedAt = previousObservedAt
          current.value = { ...previous, objectsComplete: false, previousInventoryAt: previous.fetchedAt,
            warnings: [...new Set([...previous.warnings, 'The inventory refresh was incomplete. Showing the previous Protected Data snapshot.'])] }
          return current.value
        }
        current.observedAt = this.clock()
        current.value = value
        return current.value
      }).catch(error => {
        if (this.entries.get(key) === current) this.entries.delete(key)
        throw error
      }).finally(() => { current.base = undefined })
      await current.base
    }
    if (options.recovery && !current.value!.recoveryTimesRequested) {
      current.recovery ??= enrich(current.value!).then(value => {
        current.value = value
        return current.value
      }).finally(() => { current.recovery = undefined })
      await current.recovery
    }
    return this.snapshot(current)
  }
}

const processCache = globalThis as typeof globalThis & { protectedDataCacheV2?: ProtectedDataCache }
export const protectedDataCache = processCache.protectedDataCacheV2 ??= new ProtectedDataCache()
