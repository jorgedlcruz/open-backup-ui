// Open Backup UI v1.6.0
import { cookies } from 'next/headers'
import { cache } from 'react'
import { createHmac, randomUUID } from 'node:crypto'
import { workspaceConnections, type Source } from '../data-sources/model'
import { tokenManager } from './token-manager'
import { configStore } from './config-store'
import { readCacheScope } from './read-cache-scope'
import { readSavedPulse } from './pulse-summary'
import { ENCRYPTION_KEY } from './encryption'
import type { PulseSnapshots } from '../overview/summary'

// Request-local only: the inventory, the saved totals and the React subtree
// must use the very same principal when a saved source changes accounts.
const pulseContext = cache(async () => {
  const jar = await cookies()
  const stored = configStore.getAll()
  const configured = workspaceConnections(jar,process.env,stored)
  function resolve(platform:'vbr'|'vbm') {
    const isVbr = platform === 'vbr'
    const type = isVbr ? 'vbr' : 'vb365'
    if (!configured[type]) return null
    const selected = jar.get(isVbr ? 'veeam_source_id' : 'veeam_vb365_source_id')?.value
    // Match the platform reader's fallback exactly. VBR's environment fallback
    // can use a browser bearer and must go through its authenticated endpoint.
    const id = selected || (!isVbr ? stored.find(s=>s.platform===type)?.id : undefined)
    const session = id ? tokenManager.peek(id) : null
    if (id && session && session.expiresAt > Date.now()/1000 + 60) {
      const source = configStore.getById(id)
      if (source?.platform === type) {
        const destination = new URL(`${source.protocol}://${source.host}:${source.port}`)
        const scope = readCacheScope(destination.href,session.accessToken,source)
        const view = createHmac('sha256',ENCRYPTION_KEY).update('pulse-view/'+platform+'/'+scope).digest('base64url')
        return {scope,view}
      }
    }
    // A header-only/expired session cannot prove a principal during render.
    // Give it a fresh subtree; its authenticated API call can supply totals.
    return {scope:null,view:randomUUID()}
  }
  return {vbr:resolve('vbr'),vbm:resolve('vbm')}
})

export async function pulseSources() {
  const {vbr,vbm} = await pulseContext()
  return {vbr:vbr?.view ?? null, vbm:vbm?.view ?? null}
}

// Scope session history to the selected appliance and account without sending
// its endpoint or login to the browser. Preserve existing non-Azure history.
export async function searchSources(azure?: Source) {
  const sources = await pulseSources()
  if (!azure) return sources
  const vbazure = createHmac('sha256',ENCRYPTION_KEY)
    .update(JSON.stringify(['search/vbazure',azure.id,azure.url,azure.username])).digest('base64url')
  return {...sources, vbazure}
}

export async function readInitialPulseSnapshots(): Promise<PulseSnapshots> {
  const context = await pulseContext(), result: PulseSnapshots = {}
  await Promise.all((['vbr','vbm'] as const).map(async platform => {
    const scope = context[platform]?.scope
    if (!scope) return
    try { result[platform] = await readSavedPulse(platform,scope) }
    catch { /* Fall through to the authenticated background read. */ }
  }))
  return result
}
