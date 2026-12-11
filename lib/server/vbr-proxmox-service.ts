// Open Backup UI v1.5.0
import { z } from 'zod'
import { VbrRecoveryError } from '../recovery/error'
import type { RecoverySend } from './vbr-recovery'

const paths = {
  ssh: 'validateSshConnection',
  nodes: 'validateClusterConnection',
  storage: 'nodeBackupSnapshotStorages',
  register: 'clusters',
} as const
export type ProxmoxService = {
  id: string
  post: (operation: keyof typeof paths, body: unknown, account?:{rootWithSudo?:boolean}) => Promise<unknown>
  jobDefaults: () => Promise<unknown>
  clusters: () => Promise<unknown>
  inventory: (offset:number, limit:number) => Promise<unknown>
  validateJobName: (name:string) => Promise<unknown>
  createJob: (settings:unknown) => Promise<unknown>
  workers: (offset:number) => Promise<unknown>
  workerPlacement: (resource:'storages'|'networks',clusterId:string,offset:number) => Promise<unknown>
  workerDefaults: (clusterId:string) => Promise<unknown>
  workerRecommendation: (tasks:number) => Promise<unknown>
  validateWorkerName: (name:string) => Promise<unknown>
  validateWorkerNetwork: (settings:unknown) => Promise<unknown>
  createWorker: (settings:unknown,test:boolean) => Promise<unknown>
  testWorker: (id:string) => Promise<unknown>
  workerSession: (id:string) => Promise<unknown>
}
type RequestJson = (url: URL, method: string, headers: Record<string, string>, body: string | undefined, signal: AbortSignal) =>
  Promise<{ status: number; value: unknown }>
const extension = z.object({type:z.literal('Proxmox'), instanceId:z.string().uuid(), uri:z.string()})
const unavailable = () => new VbrRecoveryError('The Proxmox VE plug-in is unavailable on this VBR source.', 409)
const problem = z.object({title:z.string().optional(),detail:z.string().optional(),message:z.string().optional()})
function discoveryFailure(value:unknown,rootWithSudo:boolean) {
  const parsed=problem.safeParse(value)
  if (parsed.success && Object.values(parsed.data).some(message=>message && /\bsudo:\s*(?:command\s+)?not found\b/i.test(message)))
    return 'The Proxmox node reported that sudo is unavailable. Use a direct root SSH credential or configure sudo for the selected account.'
  if (rootWithSudo)
    return 'VBR could not discover the cluster. This root SSH credential uses sudo. If sudo is unavailable on the entry node, select a direct root credential with elevation disabled.'
  return 'VBR could not discover the cluster. Check the Proxmox VE plug-in service log on the backup server.'
}

// The host issues a separate platform token. Only the matching same-origin web
// extension proxy may receive it, including when the service advertises a remote URI.
export async function openProxmoxService(origin: URL, send: RecoverySend, webToken: () => Promise<string>,
  json: RequestJson, signal: AbortSignal): Promise<ProxmoxService> {
  const info = z.object({data:z.array(z.unknown())}).parse(await send('/private-api/v1/vbrinfo/extensions'))
  const installed = info.data.map(row => extension.safeParse(row)).filter(result => result.success)
  if (installed.length !== 1) throw unavailable()
  const {instanceId, uri} = installed[0].data
  const prefix = '/extension/' + instanceId.toLowerCase()
  const address = new URL(uri, origin)
  if (address.origin !== origin.origin || address.username || address.password || address.search || address.hash ||
      address.pathname.toLowerCase().replace(/\/$/, '') !== prefix) throw unavailable()
  let credential: Promise<string> | undefined
  async function getPlatformToken() {
    const form = new URLSearchParams({grant_type:'vbr_common_auth',instance_id:instanceId,type:'Proxmox'})
    const reply = await json(new URL('/private-api/oauth2/vbr_extension', origin), 'POST', {
      Accept:'application/json', 'Content-Type':'application/x-www-form-urlencoded',
      Authorization:'Bearer '+await webToken(), 'x-api-version':'1.3-rev2',
    }, form.toString(), AbortSignal.any([signal,AbortSignal.timeout(30_000)]))
    const result = z.object({access_token:z.string().min(1)}).safeParse(reply.value)
    if (reply.status !== 200 || !result.success)
      throw new VbrRecoveryError('VBR could not authorize this account for its Proxmox VE plug-in.', [401,403].includes(reply.status)?reply.status:502)
    return result.data.access_token
  }
  async function call(path:string,method:'GET'|'POST',body?:unknown,operation?:keyof typeof paths|'createJob'|'createWorker'|'testWorker',account?:{rootWithSudo?:boolean}) {
    const url = new URL(prefix + '/api/v1/' + path, origin)
    const auth = await (credential ??= getPlatformToken())
    const write = operation === 'register' || operation==='createJob' || operation==='createWorker' || operation==='testWorker'
    const uncertain = operation==='createWorker' ? 'VBR could not confirm worker deployment. Check Proxies & Workers before trying again.' :
      operation==='testWorker' ? 'VBR could not confirm the worker test. Check Sessions before trying again.' :
      operation==='createJob' ? 'VBR could not confirm job creation. Check Jobs before trying again.' :
      'VBR could not confirm registration. Check VBR inventory and sessions before trying again.'
    let response
    try {
      response = await json(url, method, {Authorization:'Bearer '+auth, Accept:'application/json',...(body!==undefined?{'Content-Type':'application/json'}:{})},
        JSON.stringify(body), AbortSignal.any([signal,AbortSignal.timeout(60_000)]))
    } catch {
      throw new VbrRecoveryError(write ? uncertain : 'The Proxmox VE plug-in could not be reached.', 502, write)
    }
    if (response.status < 200 || response.status >= 300) {
      if (operation==='nodes' && response.status===500)
        throw new VbrRecoveryError(discoveryFailure(response.value,account?.rootWithSudo===true),502)
      const unknown = write && (response.status >= 500 || response.status===408)
      throw new VbrRecoveryError(unknown ? uncertain : 'The Proxmox VE plug-in rejected the request (HTTP '+response.status+').',
        response.status >= 400 && response.status < 500 ? response.status : 502, unknown)
    }
    return response.value
  }
  return {
    id:instanceId,
    post:(operation,body,account)=>call('proxmox/'+paths[operation],'POST',body,operation,account),
    jobDefaults:()=>call('jobs/defaultSettings?jobMode=Backup','GET'),
    clusters:()=>call('clusters','GET'),
    inventory:(offset,limit)=>call('inventory?offset='+offset+'&limit='+limit,'GET'),
    validateJobName:name=>call('jobs/validate','POST',{name}),
    createJob:settings=>call('jobs','POST',settings,'createJob'),
    workers:offset=>call('workers?offset='+offset+'&limit=200','GET'),
    workerPlacement:(resource,clusterId,offset)=>call('workers/'+resource+'?offset='+offset+'&limit=200','POST',{clusterId}),
    workerDefaults:clusterId=>call('workers/defaultConfiguration','POST',{clusterId}),
    workerRecommendation:tasks=>call('workers/recommendedVmSettings?maxConcurrentTasks='+tasks+'&forLocal=false','GET'),
    validateWorkerName:workerName=>call('workers/validateWorkerName','POST',{workerName}),
    validateWorkerNetwork:settings=>call('workers/validateNetworkSettings','POST',settings),
    createWorker:(settings,test)=>call('workers'+(test?'?startTestSession=true':''),'POST',settings,'createWorker'),
    testWorker:id=>call('workers/'+z.string().uuid().parse(id)+'/test','POST',undefined,'testWorker'),
    workerSession:id=>call('sessions/'+z.string().uuid().parse(id),'GET'),
  }
}
