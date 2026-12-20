// Open Backup UI v1.6.0
import { request } from 'node:https'
import { isIP } from 'node:net'
import { record, rows, text } from '../vbazure/collect'
import { readCacheScope } from './read-cache-scope'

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
function microsoft(path:string,signal:AbortSignal,auth:{form:string}|{token:string}) {
  return new Promise<Record<string,unknown>>((resolve,reject)=>{
    const login='form' in auth
    const req=request({
      hostname:login?'login.microsoftonline.com':'management.azure.com',
      method:login?'POST':'GET',path,signal,rejectUnauthorized:true,
      headers:login?{'Content-Type':'application/x-www-form-urlencoded'}:{Authorization:'Bearer '+auth.token},
    },res=>{
      res.on('error',reject)
      if (res.statusCode!==200) {
        res.destroy()
        reject(new Error('Microsoft request unavailable'))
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
    req.end(login?auth.form:undefined)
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
  if (!same(reply.token_type,'Bearer') || !token || /\s/.test(token)) throw new Error('No Azure token')
  const seconds=Math.min(Number(reply.expires_in),3600)-60
  if (seconds>0) cached={scope,token,until:Date.now()+seconds*1000}
  return token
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
export async function readAzureVmRuntime(sourceId:string,resource:AzureVm,signal:AbortSignal):Promise<Runtime|undefined> {
  const {VBAZURE_ARM_SOURCE_ID:source,VBAZURE_ARM_TENANT_ID:tenant,VBAZURE_ARM_CLIENT_ID:id,VBAZURE_ARM_CLIENT_SECRET:secret}=process.env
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
