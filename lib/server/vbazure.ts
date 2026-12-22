// Open Backup UI v1.6.0
import { cookies } from 'next/headers'
import { azureSelection } from '../data-sources/model'
import { configStore, vbrOrigin, type VBRSource } from './config-store'
import { readCacheScope } from './read-cache-scope'
import { tokenManager } from './token-manager'

export class AzureSourceError extends Error {
  constructor(message: string, public readonly status: number) { super(message) }
}

type AzureRequest = { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal }
export type AzureClient = {
  id: string
  name: string
  scope: string
  historyScope: string
  request: (path: string, init?: AzureRequest) => Promise<Response>
}

const estimates = /^\/(?:policies\/(?:virtualMachines|sql|fileShares|cosmosDb|postgresFlexible)|policy\/slaBased\/virtualMachines)\/estimateCost(?:\/export)?$/
const reads = [
  /^\/accounts\/(?:azure\/service|standard\/names)$/,
  /^\/cloudInfrastructure\/(?:virtualMachineSizes|virtualNetworks|networkSecurityGroups|sqlServers|storageAccounts)$/,
  /^\/cloudInfrastructure\/virtualNetworks\/(?:[a-zA-Z0-9]|%2[BbFf]|%3[Dd])+$/,
  /^\/(?:system\/(?:about|serverInfo|status|time)|license(?:\/resources)?|overview\/[a-zA-Z]+|operations\/[\w-]+)$/,
  /^\/(?:cloudInfrastructure\/(?:regions|subscriptions|resourceGroups|tenants)|repositories|virtualMachines|databases|fileShares|cosmosDb|postgresFlexibleServers|workers)(?:\/[\w-]+)?$/,
  /^\/(?:policies\/(?:virtualMachines|sql|fileShares|cosmosDb|postgresFlexible)|policy\/slaBased\/virtualMachines)(?:\/[\w-]+)?(?:\/(?:selectedItems|regions|excludedItems|excludedDiskItems|protectedItems))?$/,
  /^\/policy\/(?:vnet|slaBased\/(?:slaTimeSeries|slaInstances|slaSessions|slaSessionTasks)\/[\w-]+(?:\/[\w-]+)?)$/,
  /^\/policyTemplates\/(?:slaTemplate|storageTemplate)(?:\/[\w-]+(?:\/assignedProtectionPolicies)?)?$/,
  /^\/(?:restorePoints|protectedItem)\/(?:virtualMachines|sql|fileShares|cosmosDb|postgresFlexible|vnets?)(?:\/[\w-]+){0,2}$/,
  /^\/jobSessions(?:\/[\w-]+(?:\/(?:protectedItems|log|checkedItems|restoredItems))?)?$/,
  /^\/flr\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\/restore\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\/status$/i,
]

// Several appliance operations (including startEnabled) are GET routes.
// Keep the transport scoped to reporting even when the operator has write access.
function resourceUrl(origin: string, path: string, method: string) {
  const relative = path.replace(/^\/api\/v10\//, '/')
  const route = relative.split('?')[0]
  const allowed = method === 'POST' ? estimates.test(route)
    : method === 'GET' && !/\/(?:start|startEnabled)$/i.test(route) && reads.some(rule => rule.test(route))
  if (!allowed || relative.includes('#') || /[\r\n]/.test(relative)) {
    throw new AzureSourceError('Unsupported Azure appliance resource.', 400)
  }
  return new URL('/api/v10' + relative, origin)
}

function sourceScope(source: VBRSource) {
  return readCacheScope('vbazure/' + vbrOrigin(source), '', source)
}

/** Explicit IDs are for server-owned collection. Interactive views follow the browser selection. */
export async function azureClient(sourceId?: string): Promise<AzureClient> {
  const selected = sourceId ?? azureSelection(await cookies(), configStore.getAll())
  if (!selected) throw new AzureSourceError('Reconnect the Azure appliance in Data sources.', 401)
  const source = configStore.getById(selected)
  if (source?.platform !== 'vbazure' || !source.password || source.protocol !== 'https') {
    throw new AzureSourceError('Connect a Veeam Backup for Microsoft Azure appliance in Data sources.', 401)
  }
  const id = source.id
  const origin = vbrOrigin(source)
  const scope = sourceScope(source)
  const verifySelection = () => {
    const current = configStore.getById(id)
    if (current?.platform !== 'vbazure' || sourceScope(current) !== scope) {
      throw new AzureSourceError('The Azure appliance connection changed. Refresh this view.', 409)
    }
  }
  async function request(path: string, init: AzureRequest = {}) {
    const method = init.method ?? 'GET'
    const url = resourceUrl(origin, path, method)
    const timeout = AbortSignal.timeout(method === 'POST' ? 120_000 : 45_000)
    const signal = init.signal ? AbortSignal.any([timeout, init.signal]) : timeout
    const send = async (token: string | null) => {
      verifySelection()
      if (!token) throw new AzureSourceError('Reconnect the Azure appliance to renew its session.', 401)
      return fetch(url, {
        method, redirect: 'error', cache: 'no-store', signal,
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', ...(method === 'POST' ? {'Content-Type':'application/json'} : {}) },
        ...(method === 'POST' ? {body: JSON.stringify(init.body ?? {})} : {}),
      })
    }
    const token = await tokenManager.getToken(id)
    let response = await send(token)
    if (response.status === 401) {
      await response.body?.cancel()
      verifySelection()
      const renewed = tokenManager.peek(id)?.accessToken
      response = await send(renewed && renewed !== token ? renewed : await tokenManager.refreshToken(id))
    }
    verifySelection()
    return response
  }
  // History belongs to this appliance and account, including across password rotations.
  const historyScope = readCacheScope('vbazure/history/' + origin, '', { id, username: source.username })
  return { id, name: source.name || source.host, scope, historyScope, request }
}

// Deliberately separate from reporting. Even a failed connection after sending a
// restore might have started work on the appliance. Never retry the POST here.
const recoveryRoute = /^\/restorePoints\/(virtualMachines|fileShares|sql|postgresFlexible|cosmosDb\/repository|vnets)\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\/(restoreVirtualMachine|restoreDisk|restoreFile|restoreDb|retrieveData|restore)$/i

export async function submitAzureRecovery(client: AzureClient, spec: {path:string; body:Record<string,unknown>}) {
  if (!recoveryRoute.test(spec.path)) throw new AzureSourceError('Invalid Azure recovery operation.',400)
  return recoveryPost(client,spec.path,spec.body)
}

// The native wizard validates an array even for a single new VM.
export function checkAzureVmPlacement(client:AzureClient,point:string,body:Record<string,unknown>) {
  return recoveryPost(client,'/restorePoints/virtualMachines/validateRestoreVirtualMachines',{
    restoreOptions:[{...body,restorePointId:point}],
    validationSteps:['Snapshot','Region','Subscription','Permissions','ResourceGroup','StorageAccount',
      'DiskType','Name','VmSize','AvailabilityZone','AvailabilitySet','Disks','Network','Subnet','SecurityGroup'],
  })
}

const fileSessionId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i

// Browsing and closing cannot issue a write to the guest.
export function azureFileOperation(client:AzureClient, session:string, browse?:{path:string;offset:number;limit:number}) {
  if (!fileSessionId.test(session)) throw new AzureSourceError('Invalid recovery session.',400)
  if (!browse) return recoveryPost(client,'/jobSessions/'+session+'/stop')
  const params = new URLSearchParams({Offset:String(browse.offset),Limit:String(browse.limit)})
  return recoveryPost(client,'/flr/'+session+'/browse?'+params,{path:browse.path})
}

// Only a reviewed selection can reach this native operation. The server fixes
// the endpoint and omits alternativePath to keep the target on the original VM.
export function submitAzureFileRestore(client:AzureClient, session:string, itemPaths:string[], restoreType:'Keep'|'Overwrite') {
  if (!fileSessionId.test(session) || !itemPaths.length || !['Keep','Overwrite'].includes(restoreType)) {
    throw new AzureSourceError('Invalid Azure file restore operation.',400)
  }
  return recoveryPost(client,'/flr/'+session+'/restore',{itemPaths,restoreType})
}

// Policy writes use fixed v10 resources, separate from the read/estimate transport.
// A failed connection can still mean the appliance accepted a create. Never replay.
export function submitAzureVmPolicy(client: AzureClient, kind: 'classic' | 'sla', body: Record<string,unknown>) {
  const path = kind === 'sla' ? '/policy/slaBased/virtualMachines' : '/policies/virtualMachines'
  return applianceWrite(client, path, 'POST', body)
}

export function submitAzureTemplate(client: AzureClient, kind: 'sla' | 'storage', body: Record<string,unknown>) {
  const path = kind === 'sla' ? '/policyTemplates/slaTemplate' : '/policyTemplates/storageTemplate'
  return applianceWrite(client, path, 'POST', body)
}

export function submitAzureVnetPolicy(client: AzureClient, body: Record<string,unknown>) {
  return applianceWrite(client, '/policy/vnet', 'PUT', body)
}

function recoveryPost(client:AzureClient, path:string, body?:Record<string,unknown>) {
  return applianceWrite(client, path, 'POST', body, 'The appliance connection changed. Reopen the recovery wizard.')
}

async function applianceWrite(client:AzureClient, path:string, method:'POST'|'PUT', body?:Record<string,unknown>,
  changed = 'The Azure appliance connection changed. Refresh this view.') {
  const token = await tokenManager.getToken(client.id)
  const source = configStore.getById(client.id)
  if (!token || source?.platform !== 'vbazure' || source.protocol !== 'https' || sourceScope(source) !== client.scope) {
    throw new AzureSourceError(changed,409)
  }
  const url = new URL('/api/v10' + path, vbrOrigin(source))
  return fetch(url, {
    method, redirect:'error', cache:'no-store', signal:AbortSignal.timeout(90_000),
    headers:{Authorization:'Bearer '+token, Accept:'application/json', 'Content-Type':'application/json'},
    body:JSON.stringify(body),
  })
}
