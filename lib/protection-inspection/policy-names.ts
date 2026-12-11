// Open Backup UI v1.5.0
import { loadCloudPolicies } from '../cloud-policies/load'
import { policyKinds } from '../cloud-policies/model'
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import type { RecoverySend } from '../server/vbr-recovery'
import type { InspectionJob } from './model'

export type PolicyNameContext = {
  serverCredentials: boolean
  explorerPrincipalKey?: string
  getExplorer: (signal: AbortSignal) => { send: RecoverySend }
}

type Catalog = { complete: boolean; jobs: InspectionJob[] }
const processCache = globalThis as typeof globalThis & { inspectionPolicyNames?: SearchCache<Catalog> }
const cache = processCache.inspectionPolicyNames ??= new SearchCache<Catalog>(Date.now, 8, cacheRefreshMs)

export async function readPolicyNames(context: PolicyNameContext, scope: string, signal: AbortSignal, refresh?: boolean) {
  const key = JSON.stringify([scope, context.explorerPrincipalKey])
  const result = await cache.read(key, async () => {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(8_000)])
    const { send } = context.getExplorer(deadline)
    const pages = await Promise.allSettled(policyKinds.map(kind => loadCloudPolicies(send, kind, 'Daily')))
    return {
      complete: pages.every(page => page.status === 'fulfilled'),
      jobs: pages.flatMap(page => page.status === 'fulfilled' ? page.value.map(({ id, name }) => ({ id, name })) : []),
    }
  }, signal, refresh)
  return result.jobs
}
