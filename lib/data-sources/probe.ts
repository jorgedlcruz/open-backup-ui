// Open Backup UI v1.6.0
import { type Health, type Platform, unchecked } from './model'
import { canUseVbrRevision, isVbr13ServerInfo, isVbrVersionRejection, vbrRevisions } from '../vbr/version-response'

const networkErrors = [
  { codes:['EACCES','EPERM'], detail:'The application host was denied outbound network access. Check its network permissions.' },
  { codes:['ENOTFOUND','EAI_AGAIN'], detail:'The application host could not resolve the server name. Check DNS and the source address.' },
  { codes:['ECONNREFUSED'], detail:'The server refused the connection. Check the API service and port.' },
  { codes:['ENETUNREACH','EHOSTUNREACH','EHOSTDOWN'], detail:'The application host has no network route to the endpoint. Check routing and firewall rules.' },
  { codes:['ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','TimeoutError'], detail:'The connection timed out. Check the network path and API service.' },
  { codes:['DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','CERT_HAS_EXPIRED','CERT_NOT_YET_VALID','ERR_TLS_CERT_ALTNAME_INVALID','CERT_REVOKED'], detail:'TLS certificate verification failed. Check the certificate name, validity and trust chain.' },
]
const transportMessages = new Map(networkErrors.flatMap(({codes,detail})=>codes.map(code=>[code,detail] as const)))

// fetch can wrap socket errors in a cause or AggregateError. Neither error text
// nor addresses, headers or certificate objects are suitable for client output.
export function transportDiagnostic(error:unknown):{code:string;detail:string} {
  const causes = [error]
  for (let index=0; index<causes.length && index<12; index++) {
    const item=causes[index]
    if (!item || typeof item!=='object') continue
    const {code,name,cause,errors}=item as {code?:unknown;name?:unknown;cause?:unknown;errors?:unknown}
    const key=name==='TimeoutError' ? 'TimeoutError' : code
    if (typeof key==='string') {
      const detail=transportMessages.get(key)
      if (detail) return {code:key,detail}
    }
    if (cause) causes.push(cause)
    if (Array.isArray(errors)) causes.push(...errors.slice(0,4))
  }
  return {code:'TRANSPORT_ERROR',detail:'No API response received. Check the endpoint, network, TLS and service availability.'}
}

export const probes: Record<Platform, {path:string;version:string} | null> = {
  vbazure: {path:'/api/v10/system/about',version:'v10'},
  vbr: {path:'/api/v1/serverInfo',version:vbrRevisions[0]}, vb365: {path:'/v8/ServiceInstance',version:'v8'},
  one: {path:'/api/v2.3/vbr/backupServers?Limit=1',version:'v2.3'}, vro: {path:'/api/v7.21/Plans',version:'v7.21'}, kasten: null,
}
const field = (value: unknown): string | null => typeof value === 'string' && value.trim() && value.length <= 200 ? value.trim() : null
type Reply = { status: number; json: () => Promise<unknown> }
type Reader = (path: string, revision: string, authenticated: boolean) => Promise<Reply>
export async function probe(type: Platform, read: Reader, hasToken: boolean, now = () => Date.now(), application = false): Promise<Health> {
  const applicationRead = type === 'vbr' && application
  const health = unchecked(type), spec = applicationRead ? {path:'/api/v1/backupObjects?limit=1',version:'1.3-rev3'} : probes[type], start = now()
  health.checkedAt = new Date(start).toISOString()
  if (!spec) { health.detail = 'Live API checks are not implemented for this connector. Connection actions remain available.'; return health }
  health.probePath = spec.path
  try {
    let revision=spec.version, response:Reply|undefined, raw:unknown, unsupported=false
    for (const candidate of type === 'vbr' && !applicationRead ? vbrRevisions : [spec.version]) {
      revision=candidate
      // A second revision request can fail before receiving any HTTP status.
      health.connection='unchecked'
      health.httpStatus=null
      response=await read(spec.path,candidate,hasToken)
      health.connection='reachable'
      health.httpStatus=response.status
      if (type !== 'vbr' || applicationRead) break
      unsupported=false
      if (response.status >= 200 && response.status < 300) {
        raw=await response.json()
        if (isVbr13ServerInfo(raw) && !canUseVbrRevision(candidate,raw)) continue
      } else if ([400,406,501].includes(response.status)) {
        unsupported=isVbrVersionRejection(response.status,await response.json().catch(()=>null))
        if (unsupported) continue
      }
      break
    }
    // The revision table contains every public v13 contract we support.
    if (!response) throw Error('No API check was made.')
    health.connection='reachable'; health.httpStatus=response.status; health.latencyMs=Math.max(0,now()-start)
    if (response.status === 401) { health.authentication=hasToken ? 'rejected':'required'; health.detail=hasToken ? 'The API rejected the current token. Reconnect this source.':'The API is reachable and requires authentication.'; return health }
    if (response.status === 403) { health.authentication='forbidden'; health.detail='The API denied access to the check resource. Review account permissions.'; return health }
    if (unsupported || [404,405,410].includes(response.status) || (type!=='vbr' && [400,406].includes(response.status))) { health.api='unsupported'; health.detail='The configured API check is unavailable or rejected. Review the endpoint and API compatibility.'; return health }
    if (response.status < 200 || response.status >= 300) { health.api='unknown'; health.detail=`The source returned HTTP ${response.status}. It is reachable, but API access could not be verified.`; return health }
    if (type !== 'vbr' || applicationRead) raw=await response.json()
    const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string,unknown> : null
    // A login HTML page or unrelated JSON must not become a healthy API result.
    const valid = type === 'vbazure' ? !!field(data?.serverVersion)
      : applicationRead ? Array.isArray(data?.data) && data?.pagination != null : type === 'vbr' ? canUseVbrRevision(revision,data) : type === 'vb365' ? !!data && !!field(data.version) : type === 'one' ? !!data && Array.isArray(data.items) : Array.isArray(raw) || !!data && (Array.isArray(data.results) || Array.isArray(data.items) || !!data._embedded)
    if (!valid) { health.api='unknown'; health.detail='The endpoint responded, but its API response could not be verified.'; return health }
    health.api='verified'; health.apiVersion=revision; health.authentication=hasToken ? 'verified':'unknown'
    health.productVersion=type === 'vbr' ? field(data?.buildVersion) : type === 'vb365' ? field(data?.version) : type === 'vbazure' ? field(data?.serverVersion) : null
    health.serverName=type === 'vbr' || type === 'vb365' ? field(data?.name) : null
    health.serverPlatform=type === 'vbr' ? field(data?.platform) : null
    health.detail=hasToken ? 'Authenticated read succeeded. This check does not assert backup health or access to every API resource.':'API response verified without an authenticated token; authentication remains unverified.'
    return health
  } catch (error) {
    if (health.connection === 'reachable') { health.api='unknown'; health.detail='The endpoint responded but did not return a readable API response.' }
    else { health.connection='unreachable'; health.api='unknown'; health.detail=transportDiagnostic(error).detail }
    return health
  } finally { health.latencyMs=Math.max(0,now()-start); health.checkedAt=new Date(now()).toISOString() }
}
