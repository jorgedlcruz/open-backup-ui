// Open Backup UI v1.6.0
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { CATALOG_BUSY, configStore, SINGLE_VBR_CONFLICT, type VBRSource } from './config-store'
import { tokenManager } from './token-manager'
import { applicationGrant } from './application-grant'
import { getChunkedCookie, setChunkedCookie, deleteChunkedCookie } from '../utils/cookie-manager'
import { azureSelection, azureDisconnected, connectInput, editInput, endpoint, normalizePlatform, sessionKeys, sourceId, sourceInput, unchecked, type Source, type Row, type Platform } from '../data-sources/model'
import { probe, transportDiagnostic } from '../data-sources/probe'
import { vbrLoginRevision } from '../vbr/version-response'
import { ConnectionChecks } from '../data-sources/connection-summary'
import { readCacheScope } from './read-cache-scope'
import { isSameApplicationOrigin, isSecureApplicationRequest } from './request-origin'

const headers = {'Cache-Control':'private, no-store'}
const processState = globalThis as typeof globalThis & {sourceConnectionChecks?: ConnectionChecks}
const connectionChecks = processState.sourceConnectionChecks ??= new ConnectionChecks()
type Jar = Awaited<ReturnType<typeof cookies>>
export { sessionKeys }
export class SourceError extends Error { constructor(message:string, public status=400){super(message)} }
function safeError(error:unknown) {
  if(error instanceof Error && (error.message===SINGLE_VBR_CONFLICT || error.message===CATALOG_BUSY))return NextResponse.json({error:error.message},{status:409,headers})
  return NextResponse.json({error:error instanceof SourceError ? error.message:'The data-source request could not be completed. Check the connection details and try again.'},{status:error instanceof SourceError ? error.status:502,headers}) }
function sameOrigin(request:NextRequest) { if(!isSameApplicationOrigin(request))throw new SourceError('Data-source changes must originate from this application.',403) }
function sourceUrl(source:VBRSource) { return endpoint(`${source.protocol}://${source.host}:${source.port}`).url }
function selected(source:Pick<Source,'id'|'type'|'url'>, jar:Jar) {
  const keys=sessionKeys[source.type], id=jar.get(keys.id)?.value
  if(id)return id===source.id
  const url=jar.get(`${keys.token}_url`)?.value
  try {return !!getChunkedCookie(jar,keys.token) && !!url && endpoint(url).url===source.url}catch{return false}
}
export function catalog(jar:Jar, strict=false):Source[] {
  const stored=configStore.getAll(strict), all=[...stored]
  for(const id of ['env-vbr','env-vb365','env-vbazure','env-one','env-vro']) {
    const source=configStore.getById(id)
    if(source && !all.some(row=>row.platform===source.platform && sourceUrl(row)===sourceUrl(source))) all.push(source)
  }
  const azureId = azureSelection(jar, all)
  return all.map(source=>{
    const type=normalizePlatform(source.platform),url=sourceUrl(source)
    const row:Source={id:source.id,type,name:source.name || url,url,username:source.username || '',hasCredentials:!!source.hasCredentials || !!source.password,managed:source.id.startsWith('env-') ? 'environment':'saved',selected:false}
    if (type === 'vbr') row.authMethod = source.authMethod || 'password'
    row.selected=type==='vbazure' ? row.hasCredentials && row.id===azureId : selected(row,jar); return row
  })
}
export async function sourcesForClient() {
  const jar=await cookies()
  return catalog(jar).map(row=>({...row,isAuthenticated:row.selected}))
}
function resolve(id:string) {
  if(!sourceId.safeParse(id).success)throw new SourceError('Invalid data-source ID.')
  const source=configStore.getById(id)
  if(!source)throw new SourceError('This data source no longer exists. Refresh the list.',404)
  return source
}
function transportSignal(request:NextRequest) { return AbortSignal.any([request.signal,AbortSignal.timeout(15000)]) }
function sameConnection(a:VBRSource,b:VBRSource) {
  return a.platform===b.platform && a.host===b.host && a.port===b.port && a.protocol===b.protocol && a.username===b.username && a.password===b.password && (a.authMethod ?? 'password')===(b.authMethod ?? 'password')
}
function cookieToken(source:Source, jar:Jar) {
  if (!source.selected) return null
  const key = sessionKeys[source.type].token
  try {
    if (endpoint(jar.get(key + '_url')?.value || '').url === source.url) return getChunkedCookie(jar, key) || null
  } catch { /* A cookie with no verified endpoint cannot be forwarded. */ }
  return null
}
function sampleKey(source:Source, original:VBRSource, jar:Jar) {
  const token = cookieToken(source, jar)
  const configuration = readCacheScope(JSON.stringify([source.type, source.id, source.url]), '', original)
  return token ? readCacheScope(configuration, token) : configuration
}
async function check(source:Source,jar:Jar,request:NextRequest,background=false):Promise<Row> {
  if(source.type==='kasten')return {...source,health:await probe(source.type,async()=>{throw Error('unsupported')},false)}
  const original=resolve(source.id)
  if(sourceUrl(original)!==source.url || normalizePlatform(original.platform)!==source.type)throw new SourceError('Configuration changed during the check. Refresh to retry.',409)
  let token:string|null=null
  let authFailure:SourceError|null=null
  if(!background && (source.type==='vbr' || source.type==='vb365' || source.type==='vbazure')) token=await tokenManager.getToken(source.id)
  else { const cached=tokenManager.peek(source.id); if(cached && cached.expiresAt>Date.now()/1000)token=cached.accessToken }
  if(!token && source.type!=='vbazure' && original.authMethod!=='application')token=cookieToken(source, jar)
  if(!background && !token && source.hasCredentials && (source.type==='one' || source.type==='vro')) {
    try {const login=await authenticateSource(original,request);if(!sameConnection(original,resolve(source.id)))throw new SourceError('Configuration changed during authentication. Refresh to retry.',409);token=login.token;tokenManager.remember(source.id,token,login.expiresIn)}
    catch(error){if(error instanceof SourceError)authFailure=error}
  }
  if(!sameConnection(original,resolve(source.id)))throw new SourceError('Configuration changed during the check. Refresh to retry.',409)
  const signal = background ? AbortSignal.timeout(5000) : transportSignal(request)
  const health=await probe(source.type,async(path,revision,authenticated)=>fetch(new URL(path,source.url),{
    headers:{Accept:'application/json',...(authenticated && token ? {Authorization:`Bearer ${token}`} : {}),...(source.type==='vbr' ? {'x-api-version':revision}:{})},
    signal,redirect:'error',cache:'no-store',
  }),!!token,Date.now,original.authMethod==='application')
  if(authFailure && health.authentication!=='verified') {
    if(authFailure.status===401)health.authentication='rejected'
    else if(authFailure.status===403)health.authentication='forbidden'
    if(health.detail!==authFailure.message)health.detail=`${health.detail} ${authFailure.message}`
  }
  const cached=tokenManager.peek(source.id)
  health.tokenExpiresAt=cached?.expiryReported ? new Date(cached.expiresAt*1000).toISOString():null
  health.lastAuthenticated=cached?.authenticatedAt ? new Date(cached.authenticatedAt*1000).toISOString():null
  if (!background && !request.signal.aborted) connectionChecks.remember(sampleKey(source, original, jar), health)
  return {...source,health}
}
export async function readConnectionSummary(request:NextRequest) {
  try {
    const jar = await cookies()
    const sources = catalog(jar, true)
    const entries = sources.map(source => ({
      key: sampleKey(source, resolve(source.id), jar),
      check: async () => (await check(source, jar, request, true)).health,
    }))
    // Unmatched legacy sessions do not authorize probing a URL supplied by a browser cookie.
    for (const type of Object.keys(sessionKeys) as Platform[]) {
      const keys = sessionKeys[type]
      const sessionId = jar.get(keys.id)?.value
      const legacy = getChunkedCookie(jar, keys.token)
      if ((sessionId || legacy) && !sources.some(row => row.type === type && row.selected)) entries.push({
        key: readCacheScope('unresolved/' + type, JSON.stringify([sessionId, legacy])),
        check: async () => unchecked(type),
      })
    }
    return NextResponse.json(await connectionChecks.summary(entries), {headers})
  } catch { return NextResponse.json({error:'Connection status unavailable.'}, {status:503, headers}) }
}
export async function readSources(request:NextRequest) {
  try {
    const jar=await cookies(), all=catalog(jar), id=request.nextUrl.searchParams.get('id')
    if(id && !all.some(row=>row.id===id))throw new SourceError('Data source not found.',404)
    const wanted=id ? all.filter(row=>row.id===id):all, results:Row[]=new Array(wanted.length)
    let next=0
    await Promise.all(Array.from({length:Math.min(4,wanted.length)},async()=>{
      while(next<wanted.length){
        const index=next++,row=wanted[index]
        try {results[index]=request.nextUrl.searchParams.get('check')==='1' ? await check(row,jar,request):{...row,health:unchecked(row.type)}}
        catch {results[index]={...row,health:{...unchecked(row.type),detail:'The connection check could not complete. Retry this source.'}}}
      }
    }))
    return NextResponse.json({sources:results,fetchedAt:new Date().toISOString()},{headers})
  }catch(error){return safeError(error)}
}
async function clearSession(source:Source,jar:Jar) {
  if(!source.selected && !selected(source,jar))return
  const keys=sessionKeys[source.type]
  jar.delete(keys.id);jar.delete(`${keys.token}_url`);await deleteChunkedCookie(jar,keys.token)
}
async function bindSession(source:VBRSource,token:string,jar:Jar,request:NextRequest) {
  const type=normalizePlatform(source.platform),keys=sessionKeys[type],options={httpOnly:true,secure:isSecureApplicationRequest(request),sameSite:'lax' as const,path:'/',maxAge:604800}
  if(type==='vbazure')jar.delete(azureDisconnected)
  jar.set(keys.id,source.id,options);jar.set(`${keys.token}_url`,sourceUrl(source),options)
  if(type==='vbr' || type==='vb365' || type==='vbazure')await deleteChunkedCookie(jar,keys.token)
  else await setChunkedCookie(jar,keys.token,token,{...options,maxAge:28800})
}
export async function authenticateSource(source:VBRSource,request:NextRequest) {
  const type=normalizePlatform(source.platform),path=type==='vb365' ? '/v7/Token':type==='one' ? '/api/token':type==='kasten' ? '/api/v1/auth':'/api/oauth2/token'
  if(!source.username || !source.password)throw new SourceError('Enter a username and password to connect this source.',401)
  if(type==='vbazure' && source.protocol!=='https')throw new SourceError('Use HTTPS for the Azure appliance.')
  const application=source.authMethod==='application'
  if(application && (type!=='vbr' || source.protocol!=='https'))throw new SourceError('Application sign-in requires an HTTPS VBR source.')
  function failed(code:string,message:string,status:number,upstreamStatus?:number) {
    // The background health poll does not sign in. Record explicit sign-in attempts only.
    if(!request.signal.aborted)console.warn('[DataSources] Sign-in failed',{platform:type,stage:'authentication',code,...(upstreamStatus===undefined ? {} : {httpStatus:upstreamStatus})})
    return new SourceError(message,status)
  }
  let response:Response
  try {
    response=await fetch(new URL(path,sourceUrl(source)),{
      method:'POST',headers:{Accept:'application/json','Content-Type':type==='kasten' ? 'application/json':'application/x-www-form-urlencoded',...(type==='vbr' ? {'x-api-version':vbrLoginRevision}:{})},
      body:type==='kasten' ? JSON.stringify({username:source.username,password:source.password}):new URLSearchParams({grant_type:'password',username:source.username,password:source.password}),
      ...(application ? applicationGrant(source.username,source.password) : {}),
      redirect:'error',cache:'no-store',signal:transportSignal(request),
    })
  } catch(error) {
    const diagnostic=transportDiagnostic(error)
    throw failed(diagnostic.code,diagnostic.detail,502)
  }
  if(!response.ok) {
    const status=response.status
    const message=[400,401,403].includes(status)
      ? `Authentication was not accepted (HTTP ${status}). Check credentials, permissions and any MFA requirements.`
      : `The sign-in endpoint returned HTTP ${status}. Check the API endpoint and service status.`
    throw failed('HTTP_ERROR',message,[401,403].includes(status) ? status:502,status)
  }
  const data=await response.json().catch(()=>null),token=data?.access_token || data?.token || data?.accessToken
  if(typeof token!=='string' || !token || token.length>60000)throw failed('INVALID_TOKEN_RESPONSE','The source did not return an authentication token.',502,response.status)
  const expiresIn=typeof data.expires_in==='number' && Number.isFinite(data.expires_in) && data.expires_in>0 ? data.expires_in:null
  return {token,expiresIn}
}

// Connect authenticates before storing a new appliance. Subsequent sign-ins and
// edits use the same managed-source path as Settings → Data sources.
export async function connectAzure(request: NextRequest) {
  try {
    sameOrigin(request)
    const {url, name = '', ...credentials} = await request.json()
    const parsed = sourceInput.safeParse({type: 'vbazure', url, name})
    const grant = connectInput.safeParse(credentials)
    if (!parsed.success || parsed.data.url.protocol !== 'https') throw new SourceError('Use HTTPS for the Azure appliance.')
    if (!grant.success || !('username' in grant.data)) throw new SourceError('Enter a username and password to connect this source.')
    const address = parsed.data.url
    const jar = await cookies()
    function checkUnique() {
      if (catalog(jar, true).some(row => row.type === 'vbazure' && row.url === address.url)) {
        throw new SourceError('This platform and endpoint are already configured.', 409)
      }
    }
    checkUnique()
    const source: VBRSource = {
      id: 'ds-' + randomUUID(), platform: 'vbazure', name: parsed.data.name || address.host,
      host: address.host, port: address.port, protocol: address.protocol,
      username: grant.data.username, password: grant.data.password,
    }
    const login = await authenticateSource(source, request)
    await configStore.save(source, async () => checkUnique())
    if (!tokenManager.remember(source.id, login.token, login.expiresIn, source)) throw new SourceError('This source changed during authentication. Refresh and reconnect.', 409)
    await bindSession(source, login.token, jar, request)
    return NextResponse.json({success:true, sourceId:source.id}, {headers})
  } catch (error) { return safeError(error) }
}

export async function mutateSource(request:NextRequest,action:'add'|'edit'|'remove'|'connect'|'disconnect',id?:string) {
  try {
    sameOrigin(request)
    const jar=await cookies(), body=action==='remove' || action==='disconnect' ? {}:await request.json()
    if(action==='add') {
      const parsed=sourceInput.safeParse(body);if(!parsed.success)throw new SourceError('Enter a valid platform, display name and server URL.')
      const value=parsed.data
      if(value.type==='vbazure' && value.url.protocol!=='https')throw new SourceError('Use HTTPS for the Azure appliance.')
      const all=catalog(jar,true)
      if(value.type==='vbr' && all.some(row=>row.type==='vbr'))throw new SourceError(SINGLE_VBR_CONFLICT,409)
      if(all.some(row=>row.type===value.type && row.url===value.url.url))throw new SourceError('This platform and endpoint are already configured.',409)
      const source:VBRSource={id:`ds-${randomUUID()}`,platform:value.type,name:value.name,host:value.url.host,port:value.url.port,protocol:value.url.protocol,username:''}
      await configStore.save(source);return NextResponse.json({success:true,id:source.id},{status:201,headers})
    }
    const original=resolve(id || ''),type=normalizePlatform(original.platform),row=catalog(jar).find(row=>row.id===original.id) || {id:original.id,type,url:sourceUrl(original),selected:false} as Source
    if(action==='disconnect') {
      await clearSession(row,jar)
      if(type==='vbazure' && row.selected)jar.set(azureDisconnected,'1',{httpOnly:true,secure:isSecureApplicationRequest(request),sameSite:'lax',path:'/',maxAge:604800})
      return NextResponse.json({success:true},{headers})
    }
    if((action==='edit' || action==='remove') && original.id.startsWith('env-'))throw new SourceError('This source is managed by environment configuration. Update it on the server.',409)
    if(action==='remove') {await configStore.delete(original.id);tokenManager.forget(original.id);await clearSession(row,jar);return NextResponse.json({success:true},{headers})}
    if(action==='edit') {
      const parsed=editInput.safeParse(body);if(!parsed.success)throw new SourceError('Enter a valid display name and server URL.')
      const value=parsed.data,changed=value.url.url!==sourceUrl(original)
      if(type==='vbazure' && value.url.protocol!=='https')throw new SourceError('Use HTTPS for the Azure appliance.')
      if(catalog(jar).some(other=>other.id!==original.id && other.type===type && other.url===value.url.url))throw new SourceError('This platform and endpoint are already configured.',409)
      await configStore.save({...original,name:value.name,host:value.url.host,port:value.url.port,protocol:value.url.protocol,...(changed ? {password:undefined,username:''}:{})},async()=>{
        if(!sameConnection(original,resolve(original.id)))throw new SourceError('Configuration changed during the check. Refresh to retry.',409)
      })
      if(changed){tokenManager.forget(original.id);await clearSession(row,jar)}
      return NextResponse.json({success:true,requiresAuthentication:changed},{headers})
    }
    const parsed=connectInput.safeParse(body);if(!parsed.success)throw new SourceError('Provide both a username and password, or use the saved credentials.')
    const supplied=parsed.data
    if ('clientId' in supplied && type!=='vbr')throw new SourceError('Application credentials can only be used with VBR.')
    const credentials='clientId' in supplied ? {authMethod:'application' as const,username:supplied.clientId,password:supplied.clientSecret}
      : 'username' in supplied ? {authMethod:'password' as const,username:supplied.username,password:supplied.password} : undefined
    if(original.id.startsWith('env-') && credentials)throw new SourceError('Environment credentials must be updated on the server.',409)
    const candidate={...original,...credentials},result=await authenticateSource(candidate,request),current=resolve(original.id)
    if(!sameConnection(original,current))throw new SourceError('This source changed during authentication. Refresh and reconnect.',409)
    // Failed sign-ins cannot overwrite or remove the saved configuration.
    if(credentials){
      const updated={...current,...credentials}
      await configStore.save(updated,async()=>{
        const latest=resolve(current.id)
        if(!sameConnection(current,latest))throw new SourceError('This source changed during authentication. Refresh and reconnect.',409)
        updated.name=latest.name
      })
    }
    if(!sameConnection(candidate,resolve(original.id)))throw new SourceError('This source changed during authentication. Refresh and reconnect.',409)
    tokenManager.remember(original.id,result.token,result.expiresIn)
    await bindSession(candidate,result.token,jar,request)
    return NextResponse.json({success:true,id:original.id},{headers})
  }catch(error){return safeError(error)}
}
