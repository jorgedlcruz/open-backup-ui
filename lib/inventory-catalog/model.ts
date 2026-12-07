// Open Backup UI v1.4.0
import type { PluginCard } from './extension-catalog'
import { rowsFrom, type Snapshot } from '../protected-data/model'
import { vbrKind } from '../overview/inventory'
import type { OperationJob } from '../operations/model'

export const inventoryTypes = ['vmware', 'hyperv', 'groups', 'unstructured', 'entra', 'directory'] as const
export type InventoryType = typeof inventoryTypes[number]
export const catalogNames: Record<InventoryType,string> = {
  vmware: 'VMware vSphere', hyperv: 'Microsoft Hyper-V', groups: 'Protection groups',
  unstructured: 'Unstructured data', entra: 'Microsoft Entra ID', directory: 'Microsoft Active Directory',
}
export { managedServerTypes } from './platforms'
export const destinations: Record<InventoryType,string> = {
  vmware:'/vbr/infrastructure/managed-servers?platform=vmware', hyperv:'/vbr/infrastructure/managed-servers?platform=hyperv',
  groups:'/vbr/inventory/protection-groups', unstructured:'/vbr/inventory/unstructured',
  entra:'/vbr/inventory/entra', directory:'/vbr/inventory/active-directory',
}
export function addDestination(type: InventoryType) {
  if (type === 'entra' || type === 'directory') return destinations[type]+'/add'
  return '/vbr/inventory/register/'+type
}
export type CatalogJob = { id:string; name:string; date:string; result:string | null; href:string }
export function jobRun(id:string, name:string, date:string, result?:string|null):CatalogJob {
  return {id,name,date,result:result || null,href:'/vbr/jobs/'+encodeURIComponent(id)}
}
export type CatalogCard = { type: InventoryType; configured:boolean|null; protectedCount:number|null; partial:boolean; lastJob:CatalogJob|null }
export type CatalogResult = { sourceName:string; fetchedAt:string; canRegister:boolean; registrationTypes?:InventoryType[]; cards:CatalogCard[]; plugins:PluginCard[]; pluginsIncomplete:boolean; nativeIcons?:string[]; consoleUrl?:string; historyPartial:boolean; complete:boolean }
export function inventoryTypeForObject(object: Parameters<typeof vbrKind>[0]):InventoryType|null {
  const kind = vbrKind(object)
  if (object.platformName === 'VMware' || object.platformName === 'CloudDirector' || object.platformName === 'VcfAutomation') return 'vmware'
  if (object.platformName === 'HyperV') return 'hyperv'
  if (kind.category === 'vbr-computers') return 'groups'
  if (kind.category === 'vbr-entra') return 'entra'
  if (kind.category === 'vbr-unstructured') return 'unstructured'
  return null
}
function jobPlatform(type?:string|null): InventoryType|null {
  if (['VSphereBackup','CloudDirectorBackup','VcfAutomationBackup'].includes(type || '')) return 'vmware'
  if (type === 'HyperVBackup') return 'hyperv'
  if (/^(Windows|Linux|Mac|Unix)AgentBackup/.test(type || '')) return 'groups'
  if (/^EntraID.*Backup/.test(type || '')) return 'entra'
  if (['FileBackup','FileBackupCopy','ObjectStorageBackup'].includes(type || '')) return 'unstructured'
  return null
}
export type DirectoryEvidence = { protectedCount:number|null; partial:boolean; jobIds:Set<string> }
export function catalogCards(snapshot:Snapshot, jobs:OperationJob[], configured:Record<InventoryType,boolean|null>, directory:DirectoryEvidence):CatalogCard[] {
  const types = new Map(inventoryTypes.map(type=>[type,{protectedIds:new Set<string>(), unknown:new Set<string>(), jobIds:new Set<string>()}]))
  for (const row of rowsFrom(snapshot)) {
    const type=inventoryTypeForObject(row.object)
    if (!type) continue
    const group=types.get(type)!
    if (row.points === null) group.unknown.add(row.object.id)
    else if (row.points > 0) group.protectedIds.add(row.object.id)
    const jobId=row.backup?.jobId || row.object.jobId
    if (jobId) group.jobIds.add(jobId.toLowerCase())
  }
  return inventoryTypes.map(type=>{
    const group=types.get(type)!
    const ids=type==='directory' ? directory.jobIds : group.jobIds
    const job=jobs.filter(j=>ids.has(j.id.toLowerCase()) || jobPlatform(j.type)===type)
      .filter(j=>j.lastRun && Number.isFinite(Date.parse(j.lastRun)) && Date.parse(j.lastRun)>0)
      .sort((a,b)=>Date.parse(b.lastRun!)-Date.parse(a.lastRun!) || a.id.localeCompare(b.id))[0]
    const partial=!snapshot.objectsComplete || !!snapshot.previousInventoryAt || [...group.unknown].some(id=>!group.protectedIds.has(id))
    return { type, configured:configured[type], protectedCount:type==='directory' ? directory.protectedCount : partial && !group.protectedIds.size ? null : group.protectedIds.size,
      partial:type==='directory' ? directory.partial : partial, lastJob:job ? jobRun(job.id,job.name,job.lastRun!,job.lastResult):null }
  })
}
