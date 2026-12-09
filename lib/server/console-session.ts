// Open Backup UI v1.5.0
import { headers } from 'next/headers'
import { z } from 'zod'
import { configStore, vbrOrigin } from './config-store'
import { applicationOrigin } from './request-origin'
import { ConsoleAuthError, consoleTicket, type ConsoleIdentity } from './console-tickets'
import { applicationGrant } from './application-grant'
import { canUseVbrRevision, isVbr13ServerInfo, vbrLoginRevision } from '../vbr/version-response'
export { ConsoleAuthError } from './console-tickets'

export const consoleLogin = z.discriminatedUnion('method', [
  z.object({method:z.literal('application'),sourceId:z.string().min(1).max(512),clientId:z.string().trim().min(1).max(512),clientSecret:z.string().min(1).max(4096)}).strict(),
  z.object({method:z.literal('password'),sourceId:z.string().min(1).max(512),username:z.string().trim().min(1).max(512),password:z.string().min(1).max(4096)}).strict(),
])
export type ConsoleLogin = z.infer<typeof consoleLogin>
type Jar=Parameters<typeof consoleTicket>[0]
const grantResponse=z.object({access_token:z.string().min(1).max(65536), expires_in:z.number().int().positive()})
export function consoleSource() {
  const source=configStore.getVbr()
  return source ? {id:source.id,name:source.name||source.host,url:vbrOrigin(source)} : null
}
export async function requireConsoleApplication(jar:Jar) {
  const h=new Headers(await headers())
  const origin=new URL(applicationOrigin({headers:h,nextUrl:new URL('http://localhost')}))
  const current=consoleTicket(jar,origin)
  if(process.env.OPEN_BACKUP_UI_CONSOLE_AUTH!=='true' || !current)throw new ConsoleAuthError('Sign in to Open Backup UI.',401)
  const {state,id}=current
  if(state.identity.kind==='operator')throw new ConsoleAuthError('Use the VBR application workspace.',403)
  const selected=consoleSource()
  if(selected?.id!==state.identity.sourceId || selected.url!==state.sourceUrl)throw new ConsoleAuthError('The VBR source changed. Sign in again.',401)
  return {identity:{...state.identity,clientId:state.identity.clientId||state.identity.username||''}, token:state.token, target:new URL(state.sourceUrl), sessionId:id}
}
export async function authenticateConsole(input:ConsoleLogin,origin:URL) {
  const source=consoleSource()
  if(!source || source.id!==input.sourceId)throw new ConsoleAuthError('The selected VBR source is unavailable.',409)
  const target=new URL(source.url)
  if(target.protocol!=='https:')throw new ConsoleAuthError('Configure an HTTPS VBR data source to sign in.',409)
  const application=input.method==='application'
  const grant=application ? applicationGrant(input.clientId,input.clientSecret) : {
    headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded','x-api-version':vbrLoginRevision},
    body:new URLSearchParams({grant_type:'password',username:input.username,password:input.password,use_short_term_refresh:'true'}),
  }
  const res=await fetch(new URL('/api/oauth2/token',target),{method:'POST',...grant,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)})
  if(!res.ok){await res.body?.cancel();throw new ConsoleAuthError('VBR declined the supplied credentials.',[400,401,403].includes(res.status)?401:502)}
  const response=grantResponse.safeParse(await res.json().catch(()=>null))
  if(!response.success)throw new ConsoleAuthError('VBR returned an invalid token response.',502)
  const token=response.data.access_token
  let kind:ConsoleIdentity['kind']=application?'application':'restricted'
  if(!application) {
    // This 13.2 endpoint is reserved for Backup Administrators. A successful
    // password grant alone does not authorize the shared operator workspace.
    const check=await fetch(new URL('/api/v1/security/applications?limit=1',target),{headers:{accept:'application/json',authorization:'Bearer '+token,'x-api-version':'1.3-rev3'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)})
    if(check.ok){
      const body=await check.json().catch(()=>null)
      if(Array.isArray(body?.data)&&Number.isInteger(body?.pagination?.total))kind='operator'
    }else {
      await check.body?.cancel()
      if([400,404,406,501].includes(check.status)) {
        // On earlier v13 servers, /serverInfo is also restricted to the
        // Backup Administrator. Check the actual installed build before
        // using that legacy proof; a rev3 denial can never be downgraded.
        const info=await fetch(new URL('/api/v1/serverInfo',target),{headers:{accept:'application/json',authorization:'Bearer '+token,'x-api-version':vbrLoginRevision},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)})
        const body=info.ok?await info.json().catch(()=>null):null
        if(!info.ok)await info.body?.cancel()
        if(isVbr13ServerInfo(body)&&!canUseVbrRevision('1.3-rev3',body))kind='operator'
      }
    }
  }
  const active=consoleSource()
  if(active?.id!==source.id||active.url!==source.url)throw new ConsoleAuthError('The VBR source changed. Sign in again.',409)
  const identity:ConsoleIdentity={kind,method:input.method,...(application?{clientId:input.clientId}:{username:input.username}),source:source.name,sourceId:source.id,expiresAt:Date.now()+Math.min(response.data.expires_in,3600)*1000}
  return {identity,token,origin:origin.origin,sourceUrl:source.url}
}
