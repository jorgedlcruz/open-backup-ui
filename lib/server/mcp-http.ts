// Open Backup UI v1.5.0
import { timingSafeEqual } from 'node:crypto'
import { McpError } from './mcp-access'

export const mcpHeaders = { 'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff' }
export function mcpFailure(error: unknown) {
  const status = error instanceof McpError ? error.status : 503
  return Response.json({error:error instanceof McpError ? error.message : 'MCP is temporarily unavailable.'}, {
    status, headers: { ...mcpHeaders, ...(status === 401 ? { 'WWW-Authenticate':'Bearer realm="Open Backup UI MCP"' } : {}) },
  })
}
function trustedSecret(expected: string | undefined, supplied: string | null) {
  if (!expected || expected.length < 32 || !supplied) return false
  const a = Buffer.from(expected), b = Buffer.from(supplied)
  return a.length === b.length && timingSafeEqual(a,b)
}
export function mcpRequestOrigin(request: Request, browserMutation = false) {
  const host = request.headers.get('host')?.toLowerCase() ?? ''
  const loopback = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/.test(host)
  const managed = trustedSecret(process.env.OPEN_BACKUP_HTTPS_CONTROL_TOKEN, request.headers.get('x-open-backup-https'))
  const externalTls = trustedSecret(process.env.OPEN_BACKUP_MCP_PROXY_TOKEN, request.headers.get('x-mcp-proxy-token'))
  const secure = (managed || externalTls) && request.headers.get('x-forwarded-proto') === 'https'
  const origin = (secure ? 'https://' : 'http://') + host
  let configured: URL | undefined
  if (process.env.OPEN_BACKUP_MCP_ORIGIN) {
    try { configured = new URL(process.env.OPEN_BACKUP_MCP_ORIGIN) } catch { throw new McpError(503,'The configured MCP HTTPS origin is invalid.') }
    if (configured.protocol !== 'https:' || configured.username || configured.password || configured.pathname !== '/' || configured.search || configured.hash)
      throw new McpError(503,'The configured MCP HTTPS origin is invalid.')
  }
  const remoteAllowed = secure && origin === configured?.origin
  const from = request.headers.get('origin')
  const forwarded = request.headers.get('x-forwarded-host')
  const peer = request.headers.get('x-forwarded-for')
  if ((!loopback && !remoteAllowed) || (!remoteAllowed && peer && !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(peer)) ||
    (forwarded && forwarded.toLowerCase() !== host) || (from !== null && from !== origin) ||
    (browserMutation && !from) || request.headers.get('sec-fetch-site') === 'cross-site') {
    throw new McpError(403, 'Use the local application address or the configured HTTPS MCP origin.')
  }
  // An endpoint reached through a public proxy can support explicit remote admin
  // credentials. Only an actual app port on loopback may start the console proof.
  const expectedPort = secure && managed ? request.headers.get('x-forwarded-port') : process.env.PORT
  const port = new URL(origin).port || (secure ? '443' : '80')
  const localConsole=loopback && expectedPort===port && !externalTls && !request.headers.has('forwarded') &&
    !request.headers.has('cf-connecting-ip') && !request.headers.has('x-real-ip')
  return {origin,secure,localConsole,endpoint:(configured?.origin || origin) + '/api/mcp'}
}
export function checkMcpOrigin(request:Request,browserMutation=false) {
  return mcpRequestOrigin(request,browserMutation).endpoint
}
export async function boundedJson(message: Request | Response, maxBytes: number) {
  if (!/^application\/(?:[a-z0-9.+-]+\+)?json\b/i.test(message.headers.get('content-type') || ''))
    throw new McpError(415, 'A JSON message is required.')
  if (Number(message.headers.get('content-length')) > maxBytes) throw new McpError(413, 'The message exceeds the size limit.')
  const reader = message.body?.getReader()
  if (!reader) throw new McpError(400, 'A JSON message is required.')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const {value,done} = await reader.read()
      if (done) break
      size += value.length
      if (size > maxBytes) { await reader.cancel(); throw new McpError(413, 'The message exceeds the size limit.') }
      chunks.push(value)
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown }
    catch { throw new McpError(400, 'Invalid JSON message.') }
  } finally { reader.releaseLock() }
}
