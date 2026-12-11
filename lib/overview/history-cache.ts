// Open Backup UI v1.5.0
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import type { HistoryDays, HistoryMode, HistoryResult, HistorySource } from './history'

export function createHistoryCache(clock = Date.now, limit = 12) {
  const cache = new SearchCache<HistoryResult>(clock, limit, cacheRefreshMs, value => value.available)
  return (source: HistorySource, scope: string, mode: HistoryMode, days: HistoryDays,
    load: (now: Date) => Promise<HistoryResult>, signal: AbortSignal, refresh: boolean) => {
    const now = new Date(clock())
    // The UTC day identifies the first day in the range. Pass the same time to
    // the source query so a read spanning midnight always belongs to its start day.
    const key = JSON.stringify([source, scope, mode, days, now.toISOString().slice(0, 10)])
    return cache.read(key, () => load(now), signal, refresh)
  }
}

// Scope comes from the authenticated reader. Bearers and credentials never go into a browser cache.
const processCache = globalThis as typeof globalThis & { overviewHistoryCache?: ReturnType<typeof createHistoryCache> }
export const readHistoryCache = processCache.overviewHistoryCache ??= createHistoryCache()
