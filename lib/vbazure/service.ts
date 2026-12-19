// Open Backup UI v1.6.0
import { cacheRefreshMs } from '../server/cache-settings'
import { AzureSourceError, type AzureClient } from '../server/vbazure'
import { collectAzureInventory } from './collect'
import { collectAzureCosts } from './cost-collect'
import type { AzureRead, AzureInventory } from './model'
import type { AzureCosts } from './costs'

export type Pending<T> = { result: Promise<T>; finished?: number }
const inventories = new Map<string, Pending<AzureInventory>>()
const estimates = new Map<string, Pending<{data: AzureCosts; asOf: string}>>()
const completed = new Map<string, Pending<unknown>>()

// Join identical reads across views. A changed endpoint or credential gets a new scope.
export function cached<T>(store: Map<string, Pending<T>>, key: string, load: () => Promise<T>,
  refresh = false, ttl = cacheRefreshMs(), limit = 24): Promise<T> {
  const previous = store.get(key)
  if (previous && (!previous.finished || (!refresh && Date.now() - previous.finished < ttl))) {
    return previous.result
  }
  if (store.size >= limit) {
    for (const [id, entry] of store) {
      if (entry.finished) store.delete(id)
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

export function azureRead(client: AzureClient): AzureRead {
  return async (path, query) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(query ?? {})) params.set(key, String(value))
    const response = await client.request(path + (params.size ? '?' + params.toString() : ''))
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
  return cached(estimates, client.scope, async () => {
    const inventory = await getAzureInventory(client, {refresh})
    const data = await collectAzureCosts(client, inventory)
    return {data, asOf: new Date().toISOString()}
  }, refresh)
}
