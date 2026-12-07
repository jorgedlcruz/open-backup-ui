// Open Backup UI v1.4.0
import { createHash } from 'node:crypto'
import { authorizedMcpAdmin, closeManagementSession, createManagementSession, describeMcpState, getManagementSession, managementBinding, managementSession, McpError, readMcpState, updateMcp } from '@/lib/server/mcp-access'
import { boundedJson, mcpRequestOrigin, mcpFailure, mcpHeaders } from '@/lib/server/mcp-http'
import { grantableSources, resolveScopes } from '@/lib/server/mcp-sources'
import { startConsoleChallenge, consumeConsoleProof } from '@/lib/server/mcp-console'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
function connection(request:Request,mutation=false) {
  const target=mcpRequestOrigin(request,mutation)
  const suffix=createHash('sha256').update(target.origin).digest('hex').slice(0,16)
  const sessionName='obui_mcp_management_'+suffix, probeName='obui_mcp_probe_'+suffix
  const cookies=new Map((request.headers.get('cookie') || '').split(';').map(pair=>pair.trim().split('=',2) as [string,string]))
  const manager={browser:managementBinding(target.origin,request.headers.get('user-agent') || ''),token:cookies.get(sessionName) || ''}
  const headers=new Headers(mcpHeaders)
  const writeCookie=(name:string,value:string,maxAge:number)=>headers.append('Set-Cookie',
    name+'='+value+'; Path=/api/settings/mcp; Max-Age='+maxAge+'; HttpOnly; SameSite=Strict'+(target.secure ? '; Secure' : ''))
  return {...target,sessionName,probeName,cookies,manager,headers,writeCookie}
}
type Connection=ReturnType<typeof connection>
type State=Awaited<ReturnType<typeof readMcpState>>
async function settingsResponse(c:Connection,state:State,expires?:number,extra?:Record<string,unknown>) {
  const authorized=expires!==undefined
  return Response.json({...describeMcpState(state,authorized,authorized ? await grantableSources() : []),endpoint:c.endpoint,
    localConsole:c.localConsole,sessionExpiresAt:authorized ? new Date(expires).toISOString() : null,...extra},{headers:c.headers})
}
async function acceptSession(c:Connection,generation:number) {
  const granted=await createManagementSession(c.manager.browser,generation)
  c.writeCookie(c.sessionName,granted.token,Math.max(1,Math.ceil((granted.expires-Date.now())/1000)))
  return settingsResponse(c,granted.state,granted.expires)
}
export async function GET(request: Request) {
  try {
    const c=connection(request)
    const supplied=request.headers.get('x-mcp-admin-token')
    const {state,expires}=await getManagementSession(c.manager)
    if (supplied) {
      if (!await authorizedMcpAdmin(supplied)) throw new McpError(403,'The administration code is incorrect or expired.')
      if (!expires) return await acceptSession(c,state.generation)
    }
    if (expires) c.writeCookie(c.sessionName,c.manager.token,Math.max(1,Math.ceil((expires-Date.now())/1000)))
    else if (c.manager.token) c.writeCookie(c.sessionName,'',0)
    return await settingsResponse(c,state,expires)
  } catch (error) { return mcpFailure(error) }
}
export async function POST(request: Request) {
  try {
    const c=connection(request,true)
    const command = await boundedJson(request, 4096)
    const data=command as {action?:unknown;proof?:unknown} | null
    if (data?.action==='challenge') {
      if (!c.localConsole || request.headers.get('x-mcp-console')!=='1') throw new McpError(403,'Use the local application console.')
      const challenge=await startConsoleChallenge(c.origin,c.manager.browser,(await readMcpState()).generation)
      c.writeCookie(c.probeName,challenge.cookie,90)
      return Response.json({localConsole:{url:challenge.url,challenge:challenge.challenge}},{headers:c.headers})
    }
    if (data?.action==='authorize') {
      if (!c.localConsole) throw new McpError(403,'Use the local application console.')
      const generation=consumeConsoleProof(data.proof,c.cookies.get(c.probeName)||'',c.manager.browser,c.origin)
      c.writeCookie(c.probeName,'',0)
      return await acceptSession(c,generation)
    }
    if (data?.action==='lock') {
      const state=await closeManagementSession(c.manager)
      c.writeCookie(c.sessionName,'',0)
      return await settingsResponse(c,state)
    }
    // Explicit admin credentials remain available to trusted headless deployments.
    // Cookie-based callers must also pass the authorization check inside the write lock.
    const supplied=request.headers.get('x-mcp-admin-token')
    const admin=!!supplied && await authorizedMcpAdmin(supplied)
    if (supplied && !admin) throw new McpError(403,'The administration code is incorrect or expired.')
    if (!admin && !managementSession(await readMcpState(),c.manager)) throw new McpError(403,'This management session has ended.')
    const sources = await grantableSources()
    const {state,token,tokenId,expiresAt}=await updateMcp(command,ids=>resolveScopes(ids,sources),admin ? undefined : c.manager)
    if (data?.action==='disable') {
      c.writeCookie(c.sessionName,'',0)
      c.writeCookie(c.probeName,'',0)
      return await settingsResponse(c,state)
    }
    const expires=managementSession(state,c.manager)?.expires
    if (admin && !expires) {
      return Response.json({...describeMcpState(state,true,sources),endpoint:c.endpoint,localConsole:c.localConsole,
        sessionExpiresAt:null,...(token ? {token,tokenId,expiresAt} : {})},{headers:c.headers})
    }
    return await settingsResponse(c,state,expires,token ? {token,tokenId,expiresAt} : undefined)
  } catch (error) { return mcpFailure(error) }
}
