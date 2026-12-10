// Open Backup UI v1.5.0
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import { TopologyRequestError } from '../topology/load'
import { VbrRecoveryError } from '../recovery/error'
import type { CatalogResult } from './model'

export function catalogScope(cacheKey: string, principal: string | undefined, revision: string) {
  return JSON.stringify([cacheKey, principal, revision])
}

export class InventoryCatalogCache {
  private readonly registrations: SearchCache<{complete: boolean; types: string[] | null}>
  private readonly catalogs: SearchCache<CatalogResult>

  constructor(clock = Date.now) {
    // VBR can accept registration several seconds before the host appears in its summary.
    this.registrations = new SearchCache(clock, 8, 5_000)
    this.catalogs = new SearchCache(clock, 8, cacheRefreshMs)
  }

  registrationAccepted(scope: string) {
    this.registrations.invalidate(scope)
  }

  async registeredTypes(scope: string, readTypes: () => Promise<string[]>, signal: AbortSignal, refresh = false) {
    const registration = await this.registrations.read(scope, async () => {
      try {
        return {complete: true, types: [...new Set(await readTypes())].sort()}
      } catch (error) {
        if (signal.aborted || error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name) ||
          (error instanceof TopologyRequestError || error instanceof VbrRecoveryError) && error.status === 401) throw error
        // The public inventory and backup counts can still be shown without the native summary.
        return {complete: false, types: null}
      }
    }, signal, refresh)
    return registration.types
  }

  async read(scope: string, readTypes: (() => Promise<string[]>) | undefined,
    load: (types: string[] | null) => Promise<CatalogResult>, signal: AbortSignal, refresh: boolean) {
    const types = readTypes ? await this.registeredTypes(scope, readTypes, signal, refresh) : null
    return this.catalogs.read(JSON.stringify([scope, types]), () => load(types), signal, refresh)
  }
}

const processCache = globalThis as typeof globalThis & {inventoryCatalogCache?: InventoryCatalogCache}
export const inventoryCatalogCache = processCache.inventoryCatalogCache ??= new InventoryCatalogCache()
