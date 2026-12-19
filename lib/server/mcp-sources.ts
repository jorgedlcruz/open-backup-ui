// Open Backup UI v1.6.0
import { cookies } from 'next/headers'
import { createHash } from 'node:crypto'
import { type McpContext, type McpPlatform, isMcpReadPath } from '../mcp/catalog'
import { sessionKeys } from '../data-sources/model'
import { configStore, type VBRSource } from './config-store'
import { catalog } from './data-sources'
import { McpError, type Grant, type Scope, authorizeMcpClient } from './mcp-access'
import { boundedJson } from './mcp-http'
import { tokenManager } from './token-manager'

const platformOf = (source: VBRSource) => source.platform === 'vb365' ? 'vbm' : source.platform
function binding(source: VBRSource) {
  const identity = [source.id, source.platform, source.protocol, source.host.toLowerCase(), source.port, source.username]
  // VBR can authenticate either a user or an application with the same login identifier.
  if (source.platform === 'vbr') identity.push(source.authMethod ?? 'password')
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex')
}
export async function grantableSources() {
  const rows = catalog(await cookies(), true)
  return rows.flatMap(row => {
    if (row.type === 'kasten' || row.type === 'vbazure' || !row.hasCredentials || !row.username) return []
    return [{id:row.id, name:row.name, platform:row.type === 'vb365' ? 'vbm' as const : row.type}]
  })
}
export function resolveScopes(ids: string[], available: {id:string;platform:McpPlatform}[]): Scope[] {
  return ids.map(id => {
    const granted = available.find(row => row.id === id)
    const source = granted && configStore.getById(id)
    if (!granted || !source?.password || platformOf(source) !== granted.platform)
      throw new McpError(409, 'A selected data source is unavailable. Refresh Settings and retry.')
    return {id, platform:granted.platform, binding:binding(source)}
  })
}
function boundSource(scope: Scope) {
  const source = configStore.getById(scope.id)
  if (!source?.password || platformOf(source) !== scope.platform || binding(source) !== scope.binding)
    throw new McpError(403, 'The source or its account changed. Issue a new access key for this source.')
  return source
}
// Recovery Orchestrator's UI reader is environment-bound. Use the same plans resource
// at the granted destination, even when the app's environment selects another server.
async function readPlans(source: VBRSource, url: URL, signal: AbortSignal) {
  const destination = new URL(`${source.protocol}://${source.host}:${source.port}`)
  const login = async () => {
    const response = await fetch(new URL('/api/token', destination), {method:'POST', signal, redirect:'error', cache:'no-store',
      headers:{'Content-Type':'application/x-www-form-urlencoded',Accept:'application/json'},
      body:new URLSearchParams({grant_type:'password', username:source.username, password:source.password!})})
    if (!response.ok) throw new McpError(403, 'Recovery Orchestrator rejected this source account.')
    const data = await boundedJson(response, 128*1024) as {access_token?:string; expires_in?:number}
    if (!data || typeof data.access_token !== 'string' || !data.access_token) throw new McpError(502,'Recovery Orchestrator returned an invalid session.')
    const current = configStore.getById(source.id)
    if (!current || binding(source) !== binding(current) || source.password !== current.password) throw new McpError(403,'The source account changed.')
    tokenManager.remember(source.id, data.access_token, typeof data.expires_in === 'number' ? data.expires_in : null)
    return data.access_token
  }
  const target = new URL('/api/v7.21/Plans', destination)
  target.search = url.search
  const send = (token:string) => fetch(target, {headers:{Accept:'application/json', Authorization:'Bearer '+token}, cache:'no-store', redirect:'error', signal})
  const cached = tokenManager.peek(source.id)
  if (cached && cached.expiresAt > Date.now()/1000) {
    const response = await send(cached.accessToken)
    if (response.status !== 401) return response
    await response.body?.cancel()
  }
  return send(await login())
}
export function grantedContext(key: Grant, request: Request): McpContext {
  const authorization = request.headers.get('authorization')
  const verify = async (scope: Scope) => {
    const active = await authorizeMcpClient(authorization)
    if (active.id !== key.id) throw new McpError(403,'This access key was revoked.')
    return boundSource(scope)
  }
  return {
    sources:key.sources.filter(scope => {
      try { boundSource(scope); return true } catch { return false }
    }).map(scope => scope.platform),
    read:async (platform, query) => {
      const scope = key.sources.find(s => s.platform === platform)
      if (!scope || !isMcpReadPath(platform, query.path)) throw new McpError(403,'This data source or view is outside the access key scope.')
      const source = await verify(scope)
      // Next sets PORT to its own bound listener. Never forward credentials or cookies
      // to a host, port, URL or route selected by the MCP client.
      const port = Number(process.env.PORT)
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new McpError(503,'The local application listener is unavailable.')
      const localOrigin = 'http://127.0.0.1:' + port
      const url = new URL(query.path, localOrigin)
      if (url.origin !== localOrigin) throw new McpError(403,'Unsupported data source address.')
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(90_000)])
      const keys = sessionKeys[source.platform]
      const endpoint = new URL(`${source.protocol}://${source.host}:${source.port}`).origin
      const cookie = keys.id + '=' + encodeURIComponent(source.id) + '; ' + keys.token + '_url=' + encodeURIComponent(endpoint)
      const response = platform === 'vro' ? await readPlans(source, url, signal)
        : await fetch(url, {method:'GET', headers:{Accept:'application/json',Cookie:cookie}, redirect:'error', cache:'no-store', signal})
      if (!response.ok) { await response.body?.cancel(); throw new McpError(502,`The connected source could not return this view (HTTP ${response.status}).`) }
      const result = await boundedJson(response, 16*1024*1024)
      await verify(scope)
      return result
    },
  }
}
