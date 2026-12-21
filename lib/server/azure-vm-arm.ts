// Open Backup UI v1.6.0
import { request } from 'node:https'
import { isIP } from 'node:net'
import { record, rows, text } from '../vbazure/collect'
import { readCacheScope } from './read-cache-scope'
import type { AzureReader } from './azure-access'
import { queryAzureSpend, type AzureSpend } from '../vbazure/cost-variance'

type AzureVm = {azureId:string;subscriptionId:string;tenantId:string;azureEnvironment:string}
type Runtime = {powerState?:string;publicIps?:string[];privateIps?:string[]}
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const same=(actual:unknown,expected:string)=>typeof actual==='string' && actual.toLowerCase()===expected.toLowerCase()
const networkVersion='?api-version=2026-03-01'
const powerStates=new Map([
  ['powerstate/running','Running'],['powerstate/starting','Starting'],['powerstate/stopping','Stopping'],
  ['powerstate/stopped','Stopped'],['powerstate/deallocating','Deallocating'],
  ['powerstate/deallocated','Stopped (deallocated)'],['powerstate/hibernated','Hibernated'],
])

// The appliance may use a self-signed certificate. Always verify TLS to Microsoft,
// use fixed hosts, and never follow redirects or provider-supplied URLs.
function microsoft(path:string,signal:AbortSignal,auth:{form:string}|{token:string;query?:string;firstDetail?:boolean}) {
  return new Promise<Record<string,unknown>>((resolve,reject)=>{
    const login='form' in auth
    const query=login ? undefined : auth.query
    const req=request({
      hostname:login?'login.microsoftonline.com':'management.azure.com',
      method:login || query?'POST':'GET',path,signal,rejectUnauthorized:true,
      headers:login?{'Content-Type':'application/x-www-form-urlencoded'}:
        {Authorization:'Bearer '+auth.token,...(query && {'Content-Type':'application/json',ClientType:'OpenBackupUI'})},
    },res=>{
      res.on('error',reject)
      if (query && res.statusCode===204) {
        res.resume()
        resolve({properties:{columns:[],rows:[]}})
        return
      }
      if (res.statusCode!==200) {
        res.destroy()
        if (!login && auth.firstDetail && res.statusCode===400) {
          reject(new DetailQueryRejected('Azure rejected the detailed cost query.'))
          return
        }
        if (query && res.statusCode===429) {
          reject(new ArmError('Azure is limiting cost requests. Try again later.',billingRetryTime(res.headers)))
          return
        }
        reject(new ArmError(login?'Microsoft Entra rejected the application sign-in. Check its tenant, ID and secret.':
          res.statusCode===403?'Azure denied billing access. Check Cost Management Reader and billing visibility.':
            'Azure could not return the selected cost data.'))
        return
      }
      const chunks:Buffer[]=[]
      let size=0
      res.on('data',(chunk:Buffer)=>{
        if ((size+=chunk.length)>2*1024*1024) {
          res.destroy()
          reject(new Error('Microsoft response too large'))
        } else chunks.push(chunk)
      })
      res.on('end',()=>{
        try { resolve(record(JSON.parse(Buffer.concat(chunks).toString()))) }
        catch { reject(new Error('Invalid Microsoft response')) }
      })
    })
    req.on('error',reject)
    req.end(login?auth.form:query)
  })
}

let cached:{scope:string;token:string;until:number}|undefined
async function bearer(source:string,tenant:string,id:string,secret:string,signal:AbortSignal) {
  const scope=readCacheScope('arm/'+tenant,'',{id:source,username:id,password:secret})
  if (cached?.scope===scope && cached.until>Date.now()) return cached.token
  const form=new URLSearchParams({client_id:id,client_secret:secret,scope:'https://management.azure.com/.default',
    grant_type:'client_credentials'}).toString()
  const reply=await microsoft('/'+tenant+'/oauth2/v2.0/token',signal,{form})
  const token=text(reply.access_token)
  if (!same(reply.token_type,'Bearer') || !token || /\s/.test(token)) throw new ArmError('Microsoft Entra did not return an access token.')
  const seconds=Math.min(Number(reply.expires_in),3600)-60
  if (seconds>0) cached={scope,token,until:Date.now()+seconds*1000}
  return token
}

export class ArmError extends Error {
  constructor(message:string,readonly retryAt?:number) {super(message)}
}
class DetailQueryRejected extends ArmError {}

// Cost Management can return several independent limits. Respect the longest
// wait, including the standard Retry-After HTTP-date form.
function billingRetryTime(headers:import('node:http').IncomingHttpHeaders={}) {
  const now=Date.now()
  let retryAt=now
  for (const [name,value] of Object.entries(headers)) {
    if (!/^(retry-after|x-ms-ratelimit-microsoft\.costmanagement-[\w-]+-retry-after)$/i.test(name)) continue
    for (const item of Array.isArray(value)?value:[value]) {
      if (!item) continue
      const until=/^\d+$/.test(item)?now+Number(item)*1000:Date.parse(item)
      if (Number.isFinite(until) && until<=8.64e15) retryAt=Math.max(retryAt,until)
    }
  }
  return retryAt>now?retryAt:now+60_000
}

const maxBillingPages=8, maxBillingRows=25_000
const incompleteBilling=()=>new ArmError('Azure returned incomplete cost data. No total was calculated.')

// Extract only the opaque continuation token. The fixed subscription path,
// API version, request body and Microsoft host stay under our control.
function billingToken(link:unknown,path:string) {
  if (typeof link!=='string' || link.length>8192 || /#|%(?![0-9a-f]{2})/i.test(link)) throw incompleteBilling()
  const split=link.indexOf('?')
  const route=link.slice(0,split).toLowerCase()
  const expected=path.split('?')[0].toLowerCase()
  if (split<0 || (route!=='https://management.azure.com'+expected &&
    route!=='https://management.azure.com:443'+expected)) throw incompleteBilling()
  const query=new URLSearchParams(link.slice(split+1).replaceAll('+','%2B'))
  const tokens=query.getAll('$skiptoken'), versions=query.getAll('api-version')
  if (tokens.length!==1 || !tokens[0] || /[\s\p{Cc}\uFFFD]/u.test(tokens[0]) ||
    versions.length>1 || (versions.length && !/^\d{4}-\d{2}-\d{2}$/.test(versions[0])) ||
    [...query.keys()].some(key=>key!=='$skiptoken' && key!=='api-version')) throw incompleteBilling()
  return tokens[0]
}

async function billingPages(path:string,body:unknown,token:string,signal:AbortSignal,detailed:boolean) {
  const query=JSON.stringify(body)
  const seen=new Set<string>()
  const combined:unknown[]=[]
  let columns:unknown[]|undefined
  let target=path
  while (true) {
    const page=await microsoft(target,signal,{token,query,firstDetail:detailed && !seen.size})
    const data=record(page.properties)
    if (page.error || page.partial || page.nextLink!=null || data.error || data.partial ||
      !Array.isArray(data.rows) || !Array.isArray(data.columns) ||
      combined.length+data.rows.length>maxBillingRows ||
      (!data.rows.length && (seen.size || data.nextLink!=null))) throw incompleteBilling()
    columns??=data.columns
    if (JSON.stringify(columns)!==JSON.stringify(data.columns)) throw incompleteBilling()
    combined.push(...data.rows)
    if (data.nextLink==null) return {properties:{columns,rows:combined}}
    const skip=billingToken(data.nextLink,path)
    if (seen.has(skip) || seen.size>=maxBillingPages-1) throw incompleteBilling()
    seen.add(skip)
    target=path+'&$skiptoken='+encodeURIComponent(skip)
  }
}

// The only billing operation is a fixed, read-only Cost Management query.
export async function readSpend(source:string,reader:AzureReader,now=new Date()) {
  const signal=AbortSignal.timeout(28_000)
  const token=await bearer(source,reader.tenantId,reader.clientId,reader.secret,signal)
  const results:AzureSpend[]=[]
  if (reader.costs) for (const scope of reader.scopes) {
    const read=(detailed:boolean)=>queryAzureSpend(scope.subscriptionId,scope.groups,
      (path,body)=>billingPages(path,body,token,signal,detailed),now,detailed)
    try { results.push(await read(true)) }
    catch (error) {
      if (!(error instanceof DetailQueryRejected)) throw error
      results.push(await read(false))
    }
  }
  return results
}

type Kind='Microsoft.Compute/virtualMachines'|'Microsoft.Network/networkInterfaces'|'Microsoft.Network/publicIPAddresses'
function validId(id:unknown,subscription:string,kind:Kind):id is string {
  if (typeof id!=='string') return false
  const parts=id.split('/')
  const safe=(name:string)=>/^[\p{L}\p{N}_().-]{1,128}$/u.test(name) && !name.endsWith('.')
  return parts.length===9 && !parts[0] && same(parts[1],'subscriptions') && same(parts[2],subscription) &&
    same(parts[3],'resourceGroups') && safe(parts[4]) && same(parts[5],'providers') &&
    same(parts[6]+'/'+parts[7],kind) && safe(parts[8])
}

/** Read only the VM identified by Veeam and its associated NICs and IP addresses. */
export async function readAzureVmRuntime(sourceId:string,resource:AzureVm,signal:AbortSignal,reader?:AzureReader):Promise<Runtime|undefined> {
  if (reader && !reader.scopes.some(scope=>same(scope.subscriptionId,resource.subscriptionId))) return
  const source=reader ? sourceId : process.env.VBAZURE_ARM_SOURCE_ID
  const tenant=reader?.tenantId ?? process.env.VBAZURE_ARM_TENANT_ID
  const id=reader?.clientId ?? process.env.VBAZURE_ARM_CLIENT_ID
  const secret=reader?.secret ?? process.env.VBAZURE_ARM_CLIENT_SECRET
  const {azureId,subscriptionId}=resource
  if (signal.aborted || !source || source!==sourceId || !secret || !id || !uuid.test(id) || !tenant || !uuid.test(tenant) ||
    !same(resource.tenantId,tenant) || resource.azureEnvironment!=='Global' || !uuid.test(subscriptionId) ||
    !validId(azureId,subscriptionId,'Microsoft.Compute/virtualMachines')) return
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(9000)])
  const result:Runtime={}
  try {
    const token=await bearer(source,tenant,id,secret,deadline)
    async function properties(resourceId:string,query=networkVersion) {
      const response=await microsoft(encodeURI(resourceId)+query,deadline,{token})
      if (!same(response.id,resourceId)) throw new Error('Mismatched Azure resource')
      return record(response.properties)
    }
    const vm=await properties(azureId,'?api-version=2025-04-01&$expand=instanceView')
    for (const status of rows(record(vm.instanceView).statuses)) {
      const state=powerStates.get(text(status.code).toLowerCase())
      if (state) result.powerState=state
    }
    const nics=record(vm.networkProfile).networkInterfaces
    if (!Array.isArray(nics) || nics.length>8) return result
    const configs=(await Promise.all(rows(nics).map(async nic=>{
      const nicId=nic.id
      if (!validId(nicId,subscriptionId,'Microsoft.Network/networkInterfaces')) throw new Error('Invalid NIC')
      const details=await properties(nicId)
      if (!same(record(details.virtualMachine).id,azureId) || !Array.isArray(details.ipConfigurations)) throw new Error('Detached NIC')
      return rows(details.ipConfigurations).map(config=>({nicId,config}))
    }))).flat()
    const local=configs.map(({config})=>text(record(config.properties).privateIPAddress))
    if (local.every(ip=>isIP(ip))) result.privateIps=[...new Set(local)]
    if (configs.length>32) return result
    const external=await Promise.all(configs.map(async ({nicId,config})=>{
      const link=record(config.properties).publicIPAddress
      if (!config.properties || typeof config.properties!=='object' || Array.isArray(config.properties)) throw new Error('Incomplete NIC')
      if (link==null) return ''
      const publicId=record(link).id
      if (!validId(publicId,subscriptionId,'Microsoft.Network/publicIPAddresses') ||
          !same(config.id,nicId+'/ipConfigurations/'+text(config.name)) || !text(config.name)) throw new Error('Invalid public IP')
      const details=await properties(publicId)
      const ip=text(details.ipAddress)
      if (!same(record(details.ipConfiguration).id,text(config.id)) || !isIP(ip)) throw new Error('Unverified public IP')
      return ip
    }))
    result.publicIps=[...new Set(external.filter(Boolean))]
  } catch { /* Preserve independently verified facts on restricted or incomplete network reads. */ }
  if (!signal.aborted && Object.keys(result).length) return result
}
