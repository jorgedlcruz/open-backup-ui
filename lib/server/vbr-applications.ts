// Open Backup UI v1.4.0
import { createHash, randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { applicationsPath, applyRegistrationAction, getRegistration, listApplicationRoles, listRegistrations, RegistrationError, type VbrApplicationRequest } from '../identity/application-service'
import { registrationAction } from '../identity/applications'
import { resolveForEndpoint } from '../vbr/compatible-fetch'
import { isVbrVersionRejection, vbrLoginRevision } from '../vbr/version-response'
import { registrationOperation } from './application-operations'
import { configStore } from './config-store'
import { tokenManager } from './token-manager'
import { vbrBrowserToken } from './vbr-browser-token'
import { isSameApplicationOrigin, isSecureApplicationRequest } from './request-origin'
import { readBody } from './kiosk-http'

const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}
const apiPath='/api/vbr/application-registrations'
const cookieName='obui-vbr-registration-operator'
type Grant={sourceKey:string;token:string;expires:number}
const runtime=globalThis as typeof globalThis & {vbrRegistrationOperators?:Map<string,Grant>}
const grants=runtime.vbrRegistrationOperators??=new Map<string,Grant>()
const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
const signIn=z.object({action:z.literal('authorize'),sourceKey:z.string().regex(/^[a-f0-9]{64}$/),username:z.string().trim().min(1).max(512),password:z.string().min(1).max(4096)}).strict()
const minimumMessage='Application registrations require Veeam Backup & Replication 13.2 or later (REST API 1.3-rev3).'

function selectedSource(id?:string) {
  const source=id ? configStore.getById(id,false) : configStore.getVbr()
  if(!source || source.platform!=='vbr')throw new RegistrationError('Select a VBR data source to manage applications.',400)
  const target=new URL(`${source.protocol}://${source.host}:${source.port}`)
  if(!['https:','http:'].includes(target.protocol) || target.username || target.password)throw new RegistrationError('The selected VBR address is invalid.',400)
  if(target.protocol!=='https:' && !['localhost','127.0.0.1','[::1]'].includes(target.hostname))throw new RegistrationError('Use an HTTPS VBR data source to manage application registrations.',400)
  return {id:id || source.id,sourceName:source.name || source.host,sourceKey:hash(JSON.stringify([id || source.id,target.origin,source.authMethod || 'password'])),target}
}
type Selected=ReturnType<typeof selectedSource>
function checkSource(source:Selected) {
  if(selectedSource(source.id).sourceKey!==source.sourceKey)throw new RegistrationError('The VBR source changed. Reopen the application list.',409)
}
function operatorToken(request:NextRequest, jar:Awaited<ReturnType<typeof cookies>>, source:Selected):string|null {
  const key=jar.get(cookieName)?.value
  const grant=key?grants.get(hash(key)):undefined
  if(grant && grant.sourceKey===source.sourceKey && grant.expires>Date.now())return grant.token
  // Shared source selection only identifies a server. Require an independently authenticated operator for changes.
  if(jar.get('veeam_vbr_token_url')?.value) {
    const individual=vbrBrowserToken(jar,source.target,source.id)
    if(individual)return individual
  }
  return request.headers.get('authorization')?.match(/^Bearer ([^\s,]+)$/i)?.[1]??null
}
const signInRequired=()=>new RegistrationError('Sign in with a VBR Backup Administrator account to change application registrations.',401,{code:'operator_required'})

function vbrRequests(source:Selected, token:string, signal:AbortSignal):VbrApplicationRequest {
  return async (path,method='GET',body) => {
    checkSource(source)
    const mutating=method!=='GET'
    const url=new URL(path,source.target)
    if(url.origin!==source.target.origin || !/^\/api\/v1\/security\/(?:applications|roles)(?:[/?]|$)/.test(path))throw new RegistrationError('Invalid VBR application operation.',400)
    let response:Response
    try {
      response=await fetch(url,{method,headers:{Accept:'application/json',Authorization:'Bearer '+token,'x-api-version':'1.3-rev3',...(body?{'Content-Type':'application/json'}:{})},
        ...(body?{body:JSON.stringify(body)}:{}),signal,redirect:'error',cache:'no-store'})
    } catch {
      throw new RegistrationError(mutating ? 'VBR did not confirm the change. Refresh the application before trying again.' : 'The VBR server could not be reached.',502,{uncertain:mutating})
    }
    if(!response.ok) {
      if([400,406,501].includes(response.status) && isVbrVersionRejection(response.status,await response.json().catch(()=>null)))throw new RegistrationError(minimumMessage,409)
      if(response.status===401)throw signInRequired()
      if(response.status===403)throw new RegistrationError('VBR requires the Backup Administrator role for application registrations.',403,{code:'forbidden'})
      if(response.status===404)throw new RegistrationError('VBR could not find this registration. Refresh the application list.',404)
      if(response.status===400 || response.status===409)throw new RegistrationError('VBR rejected the change. Check the application name, assigned roles and expiration.',response.status)
      throw new RegistrationError('VBR could not confirm this operation. Refresh the application and review its current state.',502,{uncertain:mutating})
    }
    if(response.status===204)return undefined
    try {return await response.json()}
    catch {throw new RegistrationError('VBR returned an incomplete response. Refresh the application before continuing.',502,{uncertain:mutating})}
  }
}

async function authorize(source:Selected, input:z.infer<typeof signIn>, request:NextRequest) {
  const {target}=source
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(25_000)])
  const response=await fetch(new URL('/api/oauth2/token',target),{method:'POST',redirect:'error',cache:'no-store',signal,
    headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded','x-api-version':vbrLoginRevision},
    body:new URLSearchParams({grant_type:'password',username:input.username,password:input.password,use_short_term_refresh:'true'})})
  if(!response.ok)throw new RegistrationError('VBR could not authorize this account. Check your sign-in details and the authentication methods enabled on VBR.',[400,401,403].includes(response.status)?401:502)
  const auth=z.object({access_token:z.string().min(1).max(60000),expires_in:z.number().int().positive()}).parse(await response.json())
  // Only mint an operator session after VBR grants access to its administrator-only collection.
  await requireCompatible(source,auth.access_token,signal)
  await vbrRequests(source,auth.access_token,signal)(applicationsPath+'?skip=0&limit=1')
  const session=randomBytes(32).toString('base64url'), lifetime=Math.min(auth.expires_in,1800)
  const jar=await cookies(),old=jar.get(cookieName)?.value
  if(old)grants.delete(hash(old))
  for(const [id,grant] of grants)if(grant.expires<=Date.now())grants.delete(id)
  if(grants.size>=256)throw new RegistrationError('Operator sign-in capacity has been reached. Try again later.',503)
  grants.set(hash(session),{sourceKey:source.sourceKey,token:auth.access_token,expires:Date.now()+lifetime*1000})
  const result=NextResponse.json({authorized:true},{headers})
  result.cookies.set(cookieName,session,{httpOnly:true,sameSite:'strict',secure:isSecureApplicationRequest(request),path:apiPath,maxAge:lifetime})
  return result
}

function failure(error:unknown) {
  if(error instanceof RegistrationError)return NextResponse.json({error:error.message,...error.info},{status:error.status,headers})
  return NextResponse.json({error:'The application operation could not be completed. Refresh to check its current state.'},{status:502,headers})
}
async function requireCompatible(source:Selected,token:string,signal:AbortSignal) {
  // Restricted serverInfo access falls through to VBR's authoritative application permission check.
  const revision=await resolveForEndpoint(source.target,'Bearer '+token,signal).catch(()=>null)
  if(revision && revision!=='1.3-rev3')throw new RegistrationError(minimumMessage,409)
}
export async function readApplications(request:NextRequest) {
  try {
    const jar=await cookies(), source=selectedSource(jar.get('veeam_source_id')?.value)
    const {sourceKey,sourceName}=source
    const params=request.nextUrl.searchParams
    if(params.get('view')==='source')return NextResponse.json({sourceKey,sourceName},{headers})
    if(params.has('sourceKey')&&params.get('sourceKey')!==sourceKey)throw new RegistrationError('The VBR source changed. Reopen this page.',409)
    const id=params.get('id')
    if(id!==null&&!z.string().uuid().safeParse(id).success)throw new RegistrationError('Invalid application ID.',400)
    const operator=operatorToken(request,jar,source)
    const token=operator || await tokenManager.getToken(source.id)
    if(!token)throw signInRequired()
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(40_000)])
    await requireCompatible(source,token,signal)
    const read=vbrRequests(source,token,signal)
    const [record,roles]=await Promise.all([id?getRegistration(read,id.toLowerCase()):listRegistrations(read),listApplicationRoles(read)])
    return NextResponse.json({sourceKey,sourceName,canManage:!!operator,roles,...(id?{application:record}:{applications:record})},{headers})
  } catch(error) {return failure(error)}
}

export async function changeApplication(request:NextRequest) {
  try {
    if(!request.headers.get('origin') || request.headers.get('sec-fetch-site')==='cross-site' || !isSameApplicationOrigin(request))throw new RegistrationError('Make this change from the Open Backup UI console.',403)
    let input:unknown
    try {input=await readBody(request,128*1024)} catch {throw new RegistrationError('Use a valid JSON application request.',400)}
    const login=signIn.safeParse(input), action=registrationAction.safeParse(input)
    if(!login.success && !action.success)throw new RegistrationError('Check the application settings, role selection and expiration.',400)
    const jar=await cookies(),source=selectedSource(jar.get('veeam_source_id')?.value)
    if(source.sourceKey!==(login.data??action.data)!.sourceKey)throw new RegistrationError('The VBR source changed. Reopen this page.',409)
    if(login.success)return await authorize(source,login.data,request)
    const command=action.data!
    const token=operatorToken(request,jar,source)
    if(!token)throw signInRequired()
    const signal=AbortSignal.timeout(50_000)
    await requireCompatible(source,token,signal)
    const read=vbrRequests(source,token,signal)
    await read(applicationsPath+'?skip=0&limit=1')
    const output=await registrationOperation(source.sourceKey,command.operationId,()=>applyRegistrationAction(read,command))
    return NextResponse.json(output,{status:command.action==='create'?201:200,headers})
  } catch(error) {return failure(error)}
}
