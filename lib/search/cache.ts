// Open Backup UI v1.5.0
import type { SearchIndex, PreviewResponse } from './model'
import { cacheRefreshMs } from '../server/cache-settings'

type Entry<T> = { value?: T; observedAt: number; pending?: Promise<T> }
export const PARTIAL_CACHE_MS = 15_000
export class SearchCache<T extends { complete: boolean } = SearchIndex> {
  private entries = new Map<string, Entry<T>>()
  constructor(private clock = Date.now, private limit = 8, private ttl: number | (() => number) = 5 * 60 * 1000,
    private cacheable: (value: T) => boolean = () => true) {}

  invalidate(key: string) {
    this.entries.delete(key)
  }

  peek(key: string): T | undefined {
    const entry = this.entries.get(key)
    if (!entry?.value) return
    const ttl = entry.value.complete ? (typeof this.ttl === 'function' ? this.ttl() : this.ttl) : PARTIAL_CACHE_MS
    return this.clock() - entry.observedAt < ttl ? entry.value : undefined
  }

  async read(key: string, load: () => Promise<T>, signal: AbortSignal, refresh = false): Promise<T> {
    if (signal.aborted) throw new DOMException('Search cancelled', 'AbortError')
    const cached = refresh ? undefined : this.peek(key)
    if (cached) return cached
    const previous = this.entries.get(key)
    if (previous?.pending) {
      try { return await previous.pending }
      catch (error) {
        // A newer query may share an inventory build with a cancelled request.
        // Its own request can retry; other failures remain visible to the UI.
        if (signal.aborted || !(error instanceof Error) || error.name !== 'AbortError') throw error
        return this.read(key, load, signal)
      }
    }
    const entry: Entry<T> = { observedAt: 0 }
    this.entries.set(key, entry)
    while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!)
    entry.pending = load().then(value => {
      if (signal.aborted) throw new DOMException('Search cancelled', 'AbortError')
      if (!this.cacheable(value)) {
        if (this.entries.get(key) === entry) this.entries.delete(key)
        return value
      }
      entry.value = value
      entry.observedAt = this.clock()
      return value
    }).catch(error => {
      if (this.entries.get(key) === entry) this.entries.delete(key)
      if (signal.aborted) throw new DOMException('Search cancelled', 'AbortError')
      throw error
    }).finally(() => { entry.pending = undefined })
    return entry.pending
  }
}
// Authenticated source/principal hashes only; never cache results across sources.
const processCache = globalThis as typeof globalThis & { spotlightIndexV3?: SearchCache; spotlightPreview?: SearchCache<PreviewResponse> }
export const searchCache = processCache.spotlightIndexV3 ??= new SearchCache(Date.now, 8, cacheRefreshMs)
export const previewCache = processCache.spotlightPreview ??= new SearchCache<PreviewResponse>(Date.now, 64, cacheRefreshMs)
