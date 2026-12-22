// Open Backup UI v1.6.0
import { applicationRequest } from '../api/application-request'
import type { SearchPlatform, SearchResponse, SearchScope } from './model'

export type PlatformSearch = { status: 'loading' } | { status: 'ready'; data: SearchResponse } | { status: 'error'; message: string }
type Request = (path: string, init: RequestInit) => Promise<SearchResponse>
export const searchPath = (platform: SearchPlatform) => `/api/${platform === 'vb365' ? 'vbm' : platform}/search`

export function activePlatforms(scope: SearchScope, vbr: boolean, vb365: boolean, vbazure: boolean) {
  const active: SearchPlatform[] = []
  if (vbr) active.push('vbr')
  if (vb365) active.push('vb365')
  if (vbazure && (scope === 'all' || scope === 'workloads')) active.push('vbazure')
  return active
}

// Deliver each platform independently. Aborted searches never publish results,
// even when a transport completes after cancellation.
export async function searchPlatforms(query: string, platforms: SearchPlatform[], signal: AbortSignal,
  publish: (platform: SearchPlatform, result: PlatformSearch) => void,
  request: Request = applicationRequest<SearchResponse>, scope: SearchScope = 'all', refresh = false) {
  await Promise.all(platforms.map(async platform => {
    try {
      const data = await request(`${searchPath(platform)}?${new URLSearchParams({ q: query, scope, ...(refresh ? { refresh: '1' } : {}) })}`, { signal })
      if (!signal.aborted) publish(platform, { status: 'ready', data })
    } catch (error) {
      if (!signal.aborted) publish(platform, { status: 'error', message: error instanceof Error ? error.message : 'Search is unavailable. Please retry.' })
    }
  }))
}
