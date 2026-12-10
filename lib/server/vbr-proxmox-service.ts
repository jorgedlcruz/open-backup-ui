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
  return {id:instanceId, async post(operation, body, account) {
    const url = new URL(prefix + '/api/v1/proxmox/' + paths[operation], origin)
    const auth = await (credential ??= getPlatformToken())
    const write = operation === 'register'
    const uncertain = 'VBR could not confirm registration. Check VBR inventory and sessions before trying again.'
    let response
    try {
      response = await json(url, 'POST', {Authorization:'Bearer '+auth, Accept:'application/json','Content-Type':'application/json'},
        JSON.stringify(body), AbortSignal.any([signal,AbortSignal.timeout(60_000)]))
    } catch {
      throw new VbrRecoveryError(write ? uncertain : 'The Proxmox VE plug-in could not be reached.', 502, write)
    }
    if (response.status < 200 || response.status >= 300) {
      if (operation==='nodes' && response.status===500)
        throw new VbrRecoveryError(discoveryFailure(response.value,account?.rootWithSudo===true),502)
      const unknown = write && response.status >= 500
      throw new VbrRecoveryError(unknown ? uncertain : 'The Proxmox VE plug-in rejected the request (HTTP '+response.status+').',
        response.status >= 400 && response.status < 500 ? response.status : 502, unknown)
    }
    return response.value
  }}
}
