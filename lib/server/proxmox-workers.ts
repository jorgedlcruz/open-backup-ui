// Open Backup UI v1.5.0
import { randomUUID } from 'node:crypto'
import { isIPv4 } from 'node:net'
import { z } from 'zod'
import { VbrRecoveryError } from '../recovery/error'
import type { ProxmoxService } from './vbr-proxmox-service'

const zeroId='00000000-0000-0000-0000-000000000000'
const id=z.string().uuid().refine(value=>value!==zeroId)
const text=z.string().trim().min(1).max(512)
const ip=z.string().refine(isIPv4)
const tasks=z.number().int().min(2).max(128)
const resource=z.number().int().min(1).max(999)
const resources=z.object({cpuCount:resource,memoryGb:resource})
const sourceKey=z.string().min(1).max(256)
const create=z.object({
  sourceKey,action:z.literal('create'),hostId:id,name:z.string().trim().min(1).max(63),
  description:z.string().max(1024),storageId:text,networkId:text,maxConcurrentTasks:tasks,cpuCount:resource,memoryGb:resource,
  dhcp:z.boolean(),ipAddress:ip.optional(),subnetMask:ip.optional(),gateway:ip.optional(),vlan:z.number().int().min(1).max(4094).optional(),
  automaticDns:z.boolean(),dnsServers:z.array(ip).max(2),enableUpdater:z.boolean(),vmId:z.number().int().min(100).max(999999999).optional(),
  testAfterCreate:z.boolean(),
}).strict().refine(v=>v.dhcp || (!!v.ipAddress && !!v.subnetMask && !v.automaticDns),'Review the static IPv4 settings.')
export const workerAction=z.union([create,z.object({sourceKey,action:z.literal('test'),workerId:id}).strict()])
export const workerId=id
export const workerTasks=tasks
const worker=z.object({id,name:text.nullish(),status:z.string().nullish(),state:z.string().nullish(),
  lastTestSession:z.object({id:z.unknown().optional()}).nullish(),
  configuration:z.object({name:text,clusterName:z.string().nullish()}).nullish(),clusterName:z.string().nullish()})
const host=z.object({id,name:text,address:z.string().optional(),state:z.string()})
const storage=z.object({id:text,name:text,freeSpace:z.number().nonnegative().nullish()})
const network=z.object({id:text,name:text})
const defaultConfig=resources.extend({clusterId:id,name:z.string().nullish(),description:z.string().nullish(),storageContainerId:z.string().nullish(),
  maxConcurrentTasks:tasks,networkSettings:z.object({networks:z.array(z.object({networkId:z.string(),obtainIpAutomatically:z.boolean()})),obtainDnsAutomatically:z.boolean()}),
  updaterInternetProxySettings:z.object({internetConnectionEnabled:z.boolean()}).nullish()})
const problem=(message:string,status=400)=>new VbrRecoveryError(message,status)

async function pages<T>(read:(offset:number)=>Promise<unknown>,schema:z.ZodType<T>):Promise<T[]> {
  const all:T[]=[]
  for (;;) {
    const page=z.object({results:z.array(schema),offset:z.number().int().nonnegative(),totalCount:z.number().int().nonnegative()}).parse(await read(all.length))
    if (page.offset!==all.length || page.totalCount>25000 || (!page.results.length && all.length<page.totalCount))
      throw problem('VBR returned an incomplete Proxmox inventory.',502)
    all.push(...page.results)
    if (all.length>=page.totalCount) return all
  }
}
export async function listWorkers(service:ProxmoxService) {
  const rows=await pages(service.workers,worker)
  return rows.map(w=>{
    const name=w.configuration?.name || w.name
    if (!name) throw problem('VBR returned an unexpected Proxmox worker response.',502)
    const lastTestId=id.safeParse(w.lastTestSession?.id)
    return {id:w.id,name,hostName:w.configuration?.clusterName??w.clusterName??undefined,status:w.status??w.state??undefined,
      ...(lastTestId.success?{lastTestSessionId:lastTestId.data}:{})}
  })
}
export async function workerHosts(service:ProxmoxService) {
  return z.array(host).parse(await service.clusters()).filter(h=>h.state==='Available').map(({id,name,address})=>({id,name,address}))
}
export async function workerPlacement(service:ProxmoxService,hostId:string) {
  if (!(await workerHosts(service)).some(h=>h.id===hostId)) throw problem('The selected Proxmox host is unavailable.',409)
  const [raw,storages,networks]=await Promise.all([
    service.workerDefaults(hostId),pages(n=>service.workerPlacement('storages',hostId,n),storage),pages(n=>service.workerPlacement('networks',hostId,n),network),
  ])
  const v=defaultConfig.parse(raw)
  if (v.clusterId!==hostId) throw problem('The selected Proxmox host changed.',409)
  const adapter=v.networkSettings.networks[0]
  return {storages:storages.map(v=>({id:v.id,name:v.name,freeBytes:v.freeSpace??undefined})),networks,
    defaults:{name:v.name??'',description:v.description??'',storageId:v.storageContainerId??'',networkId:adapter?.networkId??'',
      maxConcurrentTasks:v.maxConcurrentTasks,cpuCount:v.cpuCount,memoryGb:v.memoryGb,dhcp:adapter?.obtainIpAutomatically??true,
      automaticDns:v.networkSettings.obtainDnsAutomatically,enableUpdater:v.updaterInternetProxySettings?.internetConnectionEnabled??true}}
}
export async function workerRecommendation(service:ProxmoxService,n:number) {
  return resources.parse(await service.workerRecommendation(tasks.parse(n)))
}

const inFlight=new Set<string>()
export async function submitWorker(value:z.infer<typeof workerAction>,service:ProxmoxService) {
  const key=JSON.stringify([value.sourceKey,value.action,value.action==='test'?value.workerId:value.name.toLowerCase()])
  if (inFlight.has(key)) throw problem('A request for this worker is already in progress.',409)
  inFlight.add(key)
  try {
    if (value.action==='test') {
      if (!(await listWorkers(service)).some(w=>w.id===value.workerId)) throw problem('The selected Proxmox worker is unavailable.',404)
      const receipt=z.object({sessionId:id}).safeParse(await service.testWorker(value.workerId))
      if (!receipt.success) throw new VbrRecoveryError('VBR could not confirm the worker test. Check Sessions before trying again.',502,true)
      return receipt.data
    }
    const [placement,validation]=await Promise.all([workerPlacement(service,value.hostId),service.validateWorkerName(value.name)])
    if (!z.object({isValid:z.boolean()}).parse(validation).isValid) throw problem('VBR rejected the worker name. Choose an available name.',409)
    const net=placement.networks.find(network=>network.id===value.networkId)
    if (!net || !placement.storages.some(storage=>storage.id===value.storageId)) throw problem('The selected Proxmox storage or network is unavailable.',409)
    const nic={networkId:net.id,networkName:net.name,obtainIpAutomatically:value.dhcp,
      ...(value.dhcp?{}:{ipAddress:value.ipAddress,subnetMask:value.subnetMask,defaultGateway:value.gateway}),...(value.vlan?{vlan:value.vlan}:{})}
    const dns={obtainDnsAutomatically:value.automaticDns,dnsServers:value.automaticDns?[]:value.dnsServers}
    // Validation takes a dictionary keyed by the draft NIC ID. Creation takes an array.
    const nicId=randomUUID()
    const checks=z.record(z.string(),z.object({error:z.unknown().nullish()})).parse(await service.validateWorkerNetwork({
      networks:{[nicId]:{...nic,id:nicId,index:0,name:net.name,vLan:value.vlan??0,vlanEnabled:!!value.vlan}},...dns,
    }))
    if (!Object.hasOwn(checks,nicId) || Object.values(checks).some(check=>check.error))
      throw problem('VBR rejected the worker network settings. Check the adapter, IPv4 and DNS settings.')
    const result=await service.createWorker({name:value.name,description:value.description,clusterId:value.hostId,storageContainerId:value.storageId,
      maxConcurrentTasks:value.maxConcurrentTasks,cpuCount:value.cpuCount,memoryGb:value.memoryGb,...(value.vmId?{proxmoxVmId:value.vmId}:{}),
      networkSettings:{networks:[nic],...dns},updaterInternetProxySettings:{internetConnectionEnabled:value.enableUpdater,inheritProxySettings:true},
    },value.testAfterCreate)
    const receipt=z.object({id,testSessionId:z.unknown().optional()}).safeParse(result)
    if (!receipt.success) throw new VbrRecoveryError('VBR could not confirm worker deployment. Check Proxies & Workers before trying again.',502,true)
    const session=id.safeParse(receipt.data.testSessionId)
    return {workerId:receipt.data.id,...(session.success?{testSessionId:session.data}:{})}
  } finally { inFlight.delete(key) }
}

function diagnosticLine(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const line = value.split(/[\r\n\u0085\u2028\u2029]/, 1)[0].trim()
  // Forward the event title only. Commands, credentials, URLs, dumps and stack frames can contain secrets.
  if (!line || /[\x00-\x1f\x7f<>]/.test(line) ||
      /(?:password|passwd|passphrase|secret|token|authorization|credential|bearer|connection\s*string|api[ _-]?key|private[ _-]?key|begin [\w ]+key|:\/\/|\bat \S+\(|\b(?:ssh|sudo|curl|powershell|cmd\.exe)\s+[-/]|[a-z\d+/=_-]{48,})/i.test(line)) return
  return line.slice(0, 512)
}

const progressEvent = z.object({severity:z.string(),message:z.unknown()})

export async function workerTestSession(service:ProxmoxService,sessionId:string,read:(path:string)=>Promise<unknown>) {
  let raw:unknown
  try {raw=await service.workerSession(sessionId)}
  catch(error){
    if (!(error instanceof VbrRecoveryError) || error.status!==404) throw error
    // Some platform versions return a VBR host-session ID for the native session viewer.
    raw=await read('/api/v1/sessions/'+sessionId)
  }
  const value=z.object({id,state:text,status:z.string().nullish(),sessionType:z.string().nullish(),
    result:z.union([z.string(),z.object({result:z.string(),message:z.string().nullish()})]).nullish(),
    progressState:z.object({events:z.array(z.unknown()).nullish()}).nullish()}).parse(raw)
  if (value.id.toLowerCase()!==sessionId.toLowerCase()) throw problem('VBR returned a different worker test session.',502)
  const rawResult=typeof value.result==='string'?value.result:value.result?.result
  const failed=[rawResult,value.state,value.status].some(entry=>/^(?:error|failed)$/i.test(entry??''))
  const result=failed?'Failed':rawResult
  let message=typeof value.result==='object'?diagnosticLine(value.result?.message):undefined
  if (value.sessionType==='TestWorker' && (failed || result?.toLowerCase()==='warning')) {
    let lastWarning: string | undefined
    const events=value.progressState?.events??[]
    for (let i=events.length-1;i>=0;i--) {
      const event=progressEvent.safeParse(events[i])
      if (!event.success || !/^(?:error|warning)$/i.test(event.data.severity)) continue
      const line=diagnosticLine(event.data.message)
      if (!line) continue
      if (event.data.severity.toLowerCase()==='error') {message=line;break}
      lastWarning??=line
    }
    message??=lastWarning
  }
  return {id:value.id,state:value.state,result,message,terminal:/^(?:Finished|Stopped|Canceled|Cancelled|Failed|Error)$/i.test(value.state)}
}
