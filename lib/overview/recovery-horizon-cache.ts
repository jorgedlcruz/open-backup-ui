// Open Backup UI v1.5.0
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import type { HistorySource } from './history'
import type { RecoveryHorizon } from './recovery-horizon'

const state = globalThis as typeof globalThis & { pulseRecoveryHorizon?: SearchCache<RecoveryHorizon> }
const cache = state.pulseRecoveryHorizon ??= new SearchCache<RecoveryHorizon>(Date.now, 32, cacheRefreshMs)

export function readHorizonCache(source: HistorySource, scope: string, date: string,
  load: () => Promise<RecoveryHorizon>, signal: AbortSignal) {
  return cache.read(JSON.stringify([source, scope, date]), load, signal)
}
