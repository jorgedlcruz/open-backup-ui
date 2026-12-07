// Open Backup UI v1.4.0
import { authorizeMcpClient, McpError } from '@/lib/server/mcp-access'
import { boundedJson, checkMcpOrigin, mcpFailure, mcpHeaders } from '@/lib/server/mcp-http'
import { handleMcpMessage, rpcError, supportedProtocols } from '@/lib/server/mcp-protocol'
import { grantedContext } from '@/lib/server/mcp-sources'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
async function authenticate(request: Request) {
  checkMcpOrigin(request)
  const key = await authorizeMcpClient(request.headers.get('authorization'))
  const version = request.headers.get('mcp-protocol-version')
  if (version && !supportedProtocols.some(v=>v===version)) throw new McpError(400,'Unsupported MCP protocol version.')
  return key
}
export async function POST(request: Request) {
  try {
    const key = await authenticate(request)
    const accept = request.headers.get('accept')
    if (accept && !/(?:application\/json|\*\/\*)/i.test(accept)) throw new McpError(406,'This endpoint returns application/json.')
    let body:unknown
    try { body = await boundedJson(request, 64*1024) }
    catch(error) { if (error instanceof McpError && error.status === 400) return rpcError(null,-32700,'Invalid JSON.',400); throw error }
    const response = await handleMcpMessage(body,grantedContext(key,request),key.id)
    // A combined report can contain data collected before another source finished.
    // Recheck the whole grant before releasing any part of the assembled response.
    await authorizeMcpClient(request.headers.get('authorization'))
    return response
  } catch (error) { return mcpFailure(error) }
}
// Stateless Streamable HTTP returns the JSON-RPC response on the original POST.
export async function GET(request: Request) {
  try { await authenticate(request); return new Response(null,{status:405,headers:{...mcpHeaders, Allow:'POST'}}) }
  catch (error) { return mcpFailure(error) }
}
export const DELETE = GET
