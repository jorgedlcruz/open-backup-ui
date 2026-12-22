// Open Backup UI v1.6.0
import { cacheRefreshMs } from '../server/cache-settings'
import { AzureSourceError, type AzureClient } from '../server/vbazure'
import { collectAzureCostInputs, collectAzureInventory } from './collect'
import { collectAzureCosts } from './cost-collect'
import { collectSlaReport, type SlaReport } from './sla'
import { collectWorkers, type WorkerReport } from './workers'
import type { AzureRead, AzureInventory } from './model'
import type { AzureCosts } from './costs'

export type Pending<T> = { result: Promise<T>; finished?: number }
type Snapshot<T> = { data: T; asOf: string }
export type AzureLensInputs = {
  inventory?: AzureInventory
  costs?: Snapshot<AzureCosts>
  sla?: SlaReport
  workers?: Snapshot<WorkerReport>
}

// Instrumentation and route handlers may load separate modules in the same Node process.
// Share scoped reports so previews can use results from any of those modules.
const runtime = globalThis as typeof globalThis & {
  azureInventories?: Map<string, Pending<AzureInventory>>
  azureCostEstimates?: Map<string, Pending<Snapshot<AzureCosts>>>
  azureSlaReports?: Map<string, Pending<SlaReport>>
  azureWorkerReports?: Map<string, Pending<Snapshot<WorkerReport>>>
}
const inventories = runtime.azureInventories ??= new Map<string, Pending<AzureInventory>>()
const estimates = runtime.azureCostEstimates ??= new Map<string, Pending<Snapshot<AzureCosts>>>()
const slaReports = runtime.azureSlaReports ??= new Map<string, Pending<SlaReport>>()
const workerReports = runtime.azureWorkerReports ??= new Map<string, Pending<Snapshot<WorkerReport>>>()
const completed = new Map<string, Pending<unknown>>()

// A newly accepted policy changes the job inventory, SLA membership and forecast.
// Older in-flight reports must not replace the next fresh read for this appliance.
export function invalidateAzurePolicies(scope: string) {
  for (const store of [inventories, estimates, slaReports]) {
    for (const key of store.keys()) if (key.startsWith(scope + '/')) store.delete(key)
  }
}

// Join identical reads across views. A changed endpoint or credential gets a new scope.
export function cached<T>(store: Map<string, Pending<T>>, key: string, load: () => Promise<T>,
  refresh = false, ttl = cacheRefreshMs(), limit = 24): Promise<T> {
  const previous = store.get(key)
  if (previous && (previous.finished === undefined || (!refresh && Date.now() - previous.finished < ttl))) {
    return previous.result
  }
  if (store.size >= limit) {
    for (const [id, entry] of store) {
      if (entry.finished !== undefined) store.delete(id)
      if (store.size < limit) break
    }
  }
  const entry: Pending<T> = { result: load() }
  store.set(key, entry)
  entry.result.then(() => { entry.finished = Date.now() }, () => {
    if (store.get(key) === entry) store.delete(key)
  })
  return entry.result
}

export function azureRead(client: AzureClient, signal?: AbortSignal): AzureRead {
  return async (path, query) => {
    signal?.throwIfAborted()
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query ?? {})) params.set(key, String(value))
    const response = await client.request(path + (params.size ? '?' + params.toString() : ''), signal ? {signal} : undefined)
    if (!response.ok) {
      await response.body?.cancel()
      throw new AzureSourceError('Azure appliance request failed (HTTP ' + response.status + ').', response.status)
    }
    return response.json()
  }
}

export function getAzureInventory(client: AzureClient, options: {refresh?: boolean; history?: boolean; days?: 7 | 30} = {}) {
  const days = options.days ?? 30
  const window = new Date().toISOString().slice(0, 10) + '/' + days
  const key = client.scope + '/' + window + (options.history ? '/tasks' : '/summary')
  const read = azureRead(client)
  const readCompleted: AzureRead = (path, query) => {
    const refreshPage = options.refresh && path === '/api/v10/jobSessions'
    return cached(completed, JSON.stringify([client.scope, path, query]), () => read(path, query), refreshPage, 86_400_000, 6000)
  }
  return cached(inventories, key, () => collectAzureInventory(read, {
    days, history: options.history, readCompleted,
  }), options.refresh)
}

export function getAzureCosts(client: AzureClient, refresh: boolean) {
  // A quote that started yesterday must never become today's first observation.
  const key = client.scope + '/' + new Date().toISOString().slice(0, 10)
  return cached(estimates, key, async () => {
    // Bound the full estimate below the daily collector's file lease, including policy fan-out.
    const signal = AbortSignal.timeout(8 * 60_000)
    const bounded: AzureClient = {
      ...client,
      request(path, options = {}) {
        signal.throwIfAborted()
        return client.request(path, { ...options, signal })
      },
    }
    const inventory = await collectAzureCostInputs(azureRead(bounded))
    const data = await collectAzureCosts(bounded, inventory)
    signal.throwIfAborted()
    return {data, asOf: new Date().toISOString()}
  }, refresh)
}

export function getAzureSlaReport(client: AzureClient, days: 7 | 30, refresh: boolean) {
  const asOf = new Date().toISOString()
  const key = [client.scope, asOf.slice(0, 10), days].join('/')
  return cached(slaReports, key, () => collectSlaReport(azureRead(client), days, asOf), refresh)
}

export function getAzureWorkers(client: AzureClient, refresh: boolean) {
  return cached(workerReports, client.scope, async () => {
    const data = await collectWorkers(azureRead(client))
    return {data, asOf: new Date().toISOString()}
  }, refresh)
}

// The chooser never starts a read or joins an in-flight refresh. Only successful
// requests have a completion time, and date-scoped reports expire at UTC midnight.
export async function cachedAzureLensInputs(client: AzureClient): Promise<AzureLensInputs> {
  const now = Date.now()
  const cutoff = now - cacheRefreshMs()
  const today = client.scope + '/' + new Date(now).toISOString().slice(0, 10)
  const windows = [today + '/30', today + '/7']
  function newest<T>(store: Map<string, Pending<T>>, keys: string[]) {
    let latest = cutoff
    let result: Promise<T> | undefined
    for (const key of keys) {
      const entry = store.get(key)
      if (entry?.finished !== undefined && entry.finished > latest) {
        latest = entry.finished
        result = entry.result
      }
    }
    return result
  }

  const inventory = newest(inventories, windows.flatMap(key => [key + '/tasks', key + '/summary']))
  const costs = newest(estimates, [today])
  const sla = newest(slaReports, windows)
  const workers = newest(workerReports, [client.scope])
  const inputs: AzureLensInputs = {}
  if (inventory) inputs.inventory = await inventory
  if (costs) inputs.costs = await costs
  if (sla) inputs.sla = await sla
  if (workers) inputs.workers = await workers
  return inputs
}
