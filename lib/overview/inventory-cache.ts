// Open Backup UI v1.4.0
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import { vbrInventory, type InventoryResult } from './inventory'
import { protectedDataCache } from '../protected-data/cache'
import { loadProtectedData } from '../protected-data/load'
import type { Snapshot } from '../protected-data/model'
import type { VbrReader } from '../server/vbr-read'
import { withCloudMetadata } from '../protected-data/cloud-metadata'
import { readRegisteredServerTypes } from '../inventory-catalog/extension-catalog'
import { managedServerTypes } from '../inventory-catalog/platforms'

// Server-side summaries use the existing authenticated read scope, including source and principal.
type PulseObjects = { complete: boolean; snapshot: Snapshot }
const processCache = globalThis as typeof globalThis & {
  overviewInventoryCacheV2?: SearchCache<InventoryResult>
  pulseVbrObjectInventory?: SearchCache<PulseObjects>
  pulseCloudMetadata?: SearchCache<PulseObjects>
  pulseCloudRegistration?: SearchCache<{complete:boolean; configured:boolean|null}>
}
export const inventoryCache = processCache.overviewInventoryCacheV2 ??= new SearchCache<InventoryResult>(Date.now, 8, cacheRefreshMs)
const vbrObjects = processCache.pulseVbrObjectInventory ??= new SearchCache<PulseObjects>(Date.now, 8, cacheRefreshMs)
const cloudObjects = processCache.pulseCloudMetadata ??= new SearchCache<PulseObjects>(Date.now, 8, cacheRefreshMs)
const registration = processCache.pulseCloudRegistration ??= new SearchCache<{complete:boolean;configured:boolean|null}>(Date.now, 8, cacheRefreshMs)
const applianceTypes = new Set([...managedServerTypes.aws,...managedServerTypes.azure,...managedServerTypes.gcp])
type InventoryContext = Parameters<typeof withCloudMetadata>[1]

export async function readIaasRegistration(scope:string, context:InventoryContext, signal:AbortSignal, refresh:boolean) {
  if (!context.serverCredentials) return null
  const result = await registration.read(scope, async () => {
    try {
      const access = context.getExplorer(AbortSignal.timeout(8000))
      const configured = (await readRegisteredServerTypes(access.send)).some(type => applianceTypes.has(type))
      return {complete:true, configured}
    } catch {
      signal.throwIfAborted()
      return {complete:false, configured:null}
    }
  }, signal, refresh)
  return result.configured
}

export async function readVbrObjectInventory(read: VbrReader, source: string, scope: string, signal: AbortSignal,
  refresh: boolean, existing?: Snapshot) {
  const key = JSON.stringify([scope, existing?.fetchedAt])
  // The lightweight listing and Pulse share object-only reads. A full grid snapshot
  // has its own key so it can back Pulse without changing the lightweight response.
  const { snapshot } = await vbrObjects.read(key, async () => {
    let value = !refresh && existing ? existing : await loadProtectedData(read, source, false, new Date(), false)
    if (!value.objectsComplete && !value.data.length && existing?.data.length && protectedDataCache.peek(scope) === existing) {
      value = { ...existing, objectsComplete: false, previousInventoryAt: existing.previousInventoryAt || existing.fetchedAt }
    }
    return { snapshot: value, complete: value.objectsComplete && !value.previousInventoryAt }
  }, signal, refresh)
  return snapshot
}

export async function readVbrPulseInventory(read: VbrReader, source: string, scope: string, signal: AbortSignal, refresh: boolean,
  context?: Parameters<typeof withCloudMetadata>[1]) {
  const snapshot = await readVbrObjectInventory(read,source,scope,signal,refresh,protectedDataCache.peek(scope))
  if (!context?.serverCredentials || snapshot.cloudMetadataComplete !== undefined) return snapshot
  const enriched = await cloudObjects.read(JSON.stringify([scope,snapshot.fetchedAt]),async()=>{
    const result = await withCloudMetadata(snapshot,context)
    return {snapshot:result, complete:result.cloudMetadataComplete !== false}
  },signal)
  return enriched.snapshot
}

export async function readVbrPulseOverview(read: VbrReader, source: string, scope: string, signal: AbortSignal,
  refresh: boolean, context: InventoryContext) {
  const [snapshot, iaasConfigured] = await Promise.all([
    readVbrPulseInventory(read,source,scope,signal,refresh,context),
    readIaasRegistration(scope,context,signal,refresh),
  ])
  return {...vbrInventory(snapshot), iaasConfigured}
}
