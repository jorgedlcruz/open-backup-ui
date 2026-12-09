// Open Backup UI v1.5.0
import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { isViewerResource, pageSize, viewerResources, type ViewerIdentity, type ViewerPage } from './model'
import { protectedType,resourceLabel } from '../protected-data/cloud-types'
import { applicationGrant } from '../server/application-grant'

export class ViewerError extends Error {
  constructor(message:string,readonly status:number) {super(message)}
}
type Target = {id:string;url:string}
type Session = {identity:ViewerIdentity;target:Target;token:string}
const grant = z.object({access_token:z.string().min(1).max(64000),expires_in:z.number().int().positive()})
const page = z.object({data:z.array(z.record(z.string(),z.unknown())).max(pageSize),pagination:z.object({total:z.number().int().nonnegative()})})
const string = (value:unknown) => typeof value==='string' ? value : ''

export function createViewerSessions(target:()=>Target|null,fetcher:typeof fetch=fetch,now=Date.now) {
  const sessions = new Map<string,Session>()
  function currentTarget() {
    const current=target()
    if (!current || new URL(current.url).protocol!=='https:') throw new ViewerError('Configure an HTTPS VBR data source in the operator console.',503)
    return current
  }
  function resolve(key:string) {
    const state=sessions.get(key), destination=currentTarget()
    if (!state || state.identity.expiresAt<=now() || state.target.id!==destination.id || state.target.url!==destination.url) {
      sessions.delete(key)
      throw new ViewerError('Connect the application to view this server.',401)
    }
    return state
  }
  async function send(url:URL,init:RequestInit) {
    try { return await fetcher(url,{...init,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)}) }
    catch { throw new ViewerError('The VBR REST API could not be reached.',502) }
  }
  return {
    async connect(clientId:string,secret:string,oldKey:string) {
      const destination=currentTarget()
      const result=await send(new URL('/api/oauth2/token',destination.url),{
        method:'POST',...applicationGrant(clientId,secret),
      })
      if (!result.ok) {
        await result.body?.cancel()
        throw new ViewerError('VBR declined the application connection. Check the client ID and secret, their expiration, and support for VBR 13.2.',[400,401,403].includes(result.status)?401:502)
      }
      const response=grant.safeParse(await result.json().catch(()=>null))
      if (!response.success) throw new ViewerError('VBR returned an invalid application token response.',502)
      const current=currentTarget()
      if (current.id!==destination.id || current.url!==destination.url) throw new ViewerError('The VBR source changed. Reconnect the application.',409)
      for (const [id,s] of sessions) if(s.identity.expiresAt<=now()) sessions.delete(id)
      sessions.delete(oldKey)
      if(sessions.size>=500) throw new ViewerError('The application viewer has reached its session limit.',503)
      const key=randomBytes(32).toString('base64url')
      const identity={clientId,source:new URL(destination.url).host,expiresAt:now()+Math.min(response.data.expires_in,3600)*1000}
      sessions.set(key,{identity,target:destination,token:response.data.access_token})
      return {key,identity}
    },
    who(key:string) {return resolve(key).identity},
    disconnect(key:string) {sessions.delete(key)},
    async records(key:string,resource:string|null,offset:number):Promise<ViewerPage> {
      const state=resolve(key)
      return readViewerPage(state.target,state.token,resource,offset,send,()=>{resolve(key)},()=>sessions.delete(key))
    },
  }
}

export async function readViewerPage(target:Target,token:string,resource:string|null,offset:number,
  send:(url:URL,init:RequestInit)=>Promise<Response>,recheck:()=>void|Promise<void>,revoke:()=>void,includeBackupId=false):Promise<ViewerPage> {
  if(!isViewerResource(resource) || !Number.isSafeInteger(offset) || offset<0 || offset>2147483600)
    throw new ViewerError('Choose a valid resource and page.',400)
  const spec=viewerResources[resource]
  const url=new URL('/api/v1/'+spec.path,target.url)
  url.searchParams.set('skip',String(offset));url.searchParams.set('limit',String(pageSize))
  if (resource==='sessions' || resource==='points') {
    url.searchParams.set('orderColumn','CreationTime');url.searchParams.set('orderAsc','false')
  }
  const result=await send(url,{headers:{accept:'application/json','x-api-version':'1.3-rev3',authorization:'Bearer '+token}})
  if (!result.ok) {
    await result.body?.cancel()
    if(result.status===401) {revoke();throw new ViewerError('The application token expired or was revoked. Reconnect the application.',401)}
    if(result.status===403) throw new ViewerError('The assigned VBR role does not grant access to these records.',403)
    throw new ViewerError('VBR could not return this collection.',502)
  }
  const parsed=page.safeParse(await result.json().catch(()=>null))
  if(!parsed.success) throw new ViewerError('VBR returned an unexpected collection format.',502)
  await recheck()
  const rows=parsed.data.data.map(row=>{
    const result=row.result&&typeof row.result==='object'&&'result' in row.result?string(row.result.result):''
    const workload=resource==='workloads'?{
      type:resourceLabel(protectedType({type:string(row.type),platformName:string(row.platformName)})),
      ...(includeBackupId && typeof row.backupId==='string'?{backupId:row.backupId}:{}),
      platform:string(row.platformName),points:typeof row.restorePointsCount==='number'?row.restorePointsCount:undefined,
    }:undefined
    return {id:string(row.id),name:string(row[spec.name]) || string(row.jobName) || string(row.id),
      type:string(row[spec.type]),status:result || string(row[spec.status]),date:string(row[spec.date]),...workload}
  })
  return {rows,total:parsed.data.pagination.total,offset}
}
