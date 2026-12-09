// Open Backup UI v1.5.0
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import type { HistoryDays, HistorySource } from './history'
import type { RecoveryEvidence } from './recovery-evidence'

// Item names and destinations stay in memory, scoped to the source and principal.
const state = globalThis as typeof globalThis & { pulseRecoveryEvidence?: SearchCache<RecoveryEvidence> }
const cache = state.pulseRecoveryEvidence ??= new SearchCache<RecoveryEvidence>(Date.now, 16, cacheRefreshMs)

export function readRecoveryEvidence(source: HistorySource, scope: string, days: HistoryDays,
  load: (now: Date) => Promise<RecoveryEvidence>, signal: AbortSignal, refresh: boolean) {
  const now = new Date()
  const key = JSON.stringify([source, scope, days, now.toISOString().slice(0, 10)])
  return cache.read(key, () => load(now), signal, refresh)
}
