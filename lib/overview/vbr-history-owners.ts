// Open Backup UI v1.5.0
import { z } from 'zod'
import { validId } from '../investigation/model'
import { readOperationsCollection } from '../operations/load'
import type { Collection } from '../operations/model'
import { backupKey, type Snapshot } from '../protected-data/model'
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import type { VbrReader } from '../server/vbr-read'
import type { VbrRevision } from '../vbr/revision'
import { readVbrPulseInventory } from './inventory-cache'
import { vbrKind } from './inventory'
import { pulseSectionForCategory } from './pulse-filters'
import { pluginPlatforms } from '../inventory-catalog/platforms'
import { cloudProvider } from '../protected-data/cloud-types'

export type VbrHistoryOwners = {jobIds:ReadonlySet<string>; jobNames?:ReadonlyMap<string,string>; jobCategories?:ReadonlyMap<string,string>; complete:boolean; available:boolean}

const ref = z.string().nullish()
const byId = z.object({id:ref})
const inventoryRef = z.object({objectId:ref, hostName:ref, platform:ref, urn:ref})
const inventoryRefs = z.array(inventoryRef).nullish()
const jobSchema = z.object({
  id:z.string(), name:ref, type:ref, virtualMachines:z.object({includes:inventoryRefs,excludes:z.object({vms:inventoryRefs}).nullish()}).nullish(),
  computers:z.array(byId).nullish(),
  objects:z.union([
    z.array(z.object({fileServerId:ref,objectStorageServerId:ref})),
    z.object({includes:inventoryRefs,excludes:inventoryRefs}),
  ]).nullish(),
  sources:z.array(z.object({entityId:ref})).nullish(),
  storage:z.object({tenantId:ref}).nullish(), tenant:z.object({tenantId:ref}).nullish(),
  primaryJobId:ref, sourceBackupId:ref, sourceObjects:z.object({includes:z.object({
    jobs:z.array(byId).nullish(), backups:z.array(byId).nullish(), repositories:z.array(byId).nullish(),
  }).nullish()}).nullish(),
})
const backupSchema = z.object({id:z.string(),jobId:ref,repositoryId:ref,objectsCount:z.number().nullish()})
type Job = z.infer<typeof jobSchema>
type Backup = z.infer<typeof backupSchema>

function hasInventorySelection(includes:z.infer<typeof inventoryRefs>, excludes:z.infer<typeof inventoryRefs>) {
  const identity = (item:z.infer<typeof inventoryRef>) => item.urn ||
    (item.objectId && JSON.stringify([item.platform || '',item.hostName || '',item.objectId]))
  const skipped = new Set(excludes?.map(identity))
  return !!includes?.some(item => { const key=identity(item); return !!key && !skipped.has(key) })
}

function hasWorkloadSelection(job:Job) {
  const selected = job.objects
  return validId(job.storage?.tenantId) || validId(job.tenant?.tenantId) ||
    job.computers?.some(item=>validId(item.id)) || job.sources?.some(item=>validId(item.entityId)) ||
    hasInventorySelection(job.virtualMachines?.includes,job.virtualMachines?.excludes?.vms) ||
    (Array.isArray(selected)
      ? selected.some(item=>validId(item.fileServerId) || validId(item.objectStorageServerId))
      : hasInventorySelection(selected?.includes,selected?.excludes))
}

export function collectVbrHistoryOwners(snapshot:Pick<Snapshot,'data'|'objectsComplete'|'previousInventoryAt'|'backups'|'backupLinks'>|undefined, jobs:Collection<Job>, backups:Collection<Backup>):VbrHistoryOwners {
  const jobIds = new Set<string>(), workloadBackups = new Set<string>(), repositories = new Set<string>()
  const byJob=new Map<string,Set<string>>(), byBackup=new Map<string,Set<string>>(), byRepository=new Map<string,Set<string>>()
  function addCategories(map:Map<string,Set<string>>, id:string|null|undefined, values?:Iterable<string>) {
    if (!validId(id) || !values) return false
    const key=id.toLowerCase(), set=map.get(key) ?? new Set<string>(), before=set.size
    for (const category of values) set.add(category)
    map.set(key,set)
    return before!==set.size
  }
  const addId = (set:Set<string>, id?:string|null) => { if(validId(id)) set.add(id.toLowerCase()) }
  for(const item of snapshot?.data ?? []) {
    const kind=vbrKind(item)
    const categories=kind.category==='vbr-other' && !item.platformName ? undefined : [kind.category]
    addId(jobIds,item.jobId)
    addId(workloadBackups,item.backupId)
    const linkedBackup=snapshot?.backupLinks?.[backupKey(item)]
    addId(workloadBackups,linkedBackup)
    addId(repositories,item.repositoryId)
    addCategories(byJob,item.jobId,categories)
    addCategories(byBackup,item.backupId,categories)
    addCategories(byBackup,linkedBackup,categories)
    addCategories(byRepository,item.repositoryId,categories)
  }
  for(const backup of [...backups.data,...(snapshot?.backups.data ?? [])]) {
    if((backup.objectsCount ?? 0)>0 || workloadBackups.has(backup.id.toLowerCase())) {
      addId(workloadBackups,backup.id)
      addId(jobIds,backup.jobId)
      addId(repositories,backup.repositoryId)
      const categories=byBackup.get(backup.id.toLowerCase())
      addCategories(byJob,backup.jobId,categories)
      addCategories(byRepository,backup.repositoryId,categories)
    }
  }
  // A backup-copy source can be a job, a backup or a whole repository. Follow
  // configured source IDs only when they lead back to a workload.
  const copies = new Map<string,string[]>()
  for(const job of jobs.data) {
    if(!validId(job.id)) continue
    const source=job.sourceObjects?.includes
    for (const backup of [job.sourceBackupId,...(source?.backups ?? []).map(item=>item.id)])
      addCategories(byJob,job.id,byBackup.get(backup?.toLowerCase() ?? ''))
    for (const repo of source?.repositories ?? [])
      addCategories(byJob,job.id,byRepository.get(repo.id?.toLowerCase() ?? ''))
    if (!byJob.has(job.id.toLowerCase())) {
      const category=jobDefinitionCategory(job)
      if (category) addCategories(byJob,job.id,[category])
    }
    if(hasWorkloadSelection(job) || workloadBackups.has(job.sourceBackupId?.toLowerCase() ?? '') ||
        source?.backups?.some(item=>workloadBackups.has(item.id?.toLowerCase() ?? '')) ||
        source?.repositories?.some(item=>repositories.has(item.id?.toLowerCase() ?? ''))) addId(jobIds,job.id)
    for(const parent of [job.primaryJobId,...(source?.jobs ?? []).map(item=>item.id)]) {
      if(!validId(parent)) continue
      const key=parent.toLowerCase()
      const dependents=copies.get(key) ?? []
      dependents.push(job.id.toLowerCase())
      copies.set(key,dependents)
    }
  }
  // Set iteration also visits newly linked copy jobs, including copy chains.
  for(const id of jobIds) for(const copy of copies.get(id) ?? []) jobIds.add(copy)
  // A copy can depend on other copies and more than one source. Propagate only
  // new category evidence, so cycles terminate and ordering does not matter.
  const queue=[...byJob.keys()]
  for (let i=0;i<queue.length;i++) {
    const id=queue[i]
    for (const copy of copies.get(id) ?? []) if (addCategories(byJob,copy,byJob.get(id))) queue.push(copy)
  }
  const jobCategories=new Map<string,string>()
  for (const [id,values] of byJob) {
    if (!jobIds.has(id) || !values.size) continue
    const types=[...values], sections=new Set(types.map(type=>pulseSectionForCategory('vbr',type)))
    if (sections.size===1) jobCategories.set(id,types.length===1 ? types[0] : sections.has('iaas') ? 'vbr-iaas-other' : 'vbr-other')
  }
  const complete=!!snapshot?.objectsComplete && !snapshot.previousInventoryAt && jobs.complete && backups.complete
  const jobNames = new Map<string,string>()
  for (const job of jobs.data) if (job.name && jobIds.has(job.id.toLowerCase())) jobNames.set(job.id.toLowerCase(),job.name)
  return {jobIds,jobNames,jobCategories,complete,available:complete || jobIds.size>0}
}

function jobDefinitionCategory(job:Job) {
  const type=job.type || ''
  const plugin=pluginPlatforms.find(p=>p.job===type)
  if (plugin) return cloudProvider(plugin.platform) ? 'vbr-iaas-other' : 'vbr-vms'
  if (/^EntraID/.test(type) || validId(job.storage?.tenantId) || validId(job.tenant?.tenantId)) return 'vbr-entra'
  if (/^(Windows|Linux)AgentBackup/.test(type) || job.computers?.some(item=>validId(item.id))) return 'vbr-computers'
  if (['FileBackup','FileBackupCopy','ObjectStorageBackup'].includes(type) || Array.isArray(job.objects) && job.objects.some(item=>validId(item.fileServerId) || validId(item.objectStorageServerId))) return 'vbr-unstructured'
  if (['VSphereBackup','VSphereReplica','HyperVBackup','HyperVReplica','CloudDirectorBackup'].includes(type) || hasInventorySelection(job.virtualMachines?.includes,job.virtualMachines?.excludes?.vms)) return 'vbr-vms'
  return undefined
}

const cacheState=globalThis as typeof globalThis & {pulseVbrHistoryOwners?:SearchCache<VbrHistoryOwners>}
const ownerCache=cacheState.pulseVbrHistoryOwners ??= new SearchCache<VbrHistoryOwners>(Date.now,16,cacheRefreshMs,v=>v.complete)

function keepFailure(error:unknown, signal:AbortSignal) {
  if(signal.aborted || isAccessOrCancellation(error)) throw error
}

function isAccessOrCancellation(error:unknown) {
  return (error instanceof Error && ['AbortError','TimeoutError'].includes(error.name)) ||
      (error && typeof error==='object' && 'status' in error && [401,403].includes(Number(error.status)))
}

// The Jobs catalogue pages its underlying slots before omitting definitions that
// this REST revision cannot represent. Its count can therefore be smaller than
// its limit even in the middle of the catalogue. Sessions use a different contract.
export async function readVbrOwnerJobs(read:(path:string)=>Promise<unknown>):Promise<Collection<Job>> {
  const jobs=new Map<string,Job>()
  const integer=z.number().int().nonnegative()
  const pageSchema=z.object({data:z.array(jobSchema),pagination:z.object({
    skip:integer.optional(),count:integer.optional(),limit:integer.positive().optional(),total:integer.optional(),
  }).optional()})
  let offset=0, expected:number|undefined
  const result=(complete:boolean)=>({data:[...jobs.values()],available:true,complete})
  const limit=200
  for(let page=0;page<100;page++) {
    let response
    try { response=pageSchema.parse(await read('/api/v1/jobs?skip='+offset+'&limit='+limit)) }
    catch(error) {
      if(!page || isAccessOrCancellation(error)) throw error
      return result(false)
    }
    const meta=response.pagination, width=meta?.limit ?? limit
    if(width>limit || response.data.length>width || (meta?.skip!==undefined && meta.skip!==offset) ||
        (meta?.count!==undefined && meta.count!==response.data.length) ||
        (expected!==undefined && meta?.total!==expected)) return result(false)
    expected=meta?.total
    if(expected!==undefined && offset+response.data.length>expected) return result(false)
    for(const job of response.data) {
      const key=job.id.toLowerCase()
      if(!validId(key) || jobs.has(key)) return result(false)
      jobs.set(key,job)
    }
    if(expected===undefined && response.data.length<width) return result(true)
    offset+=width
    if(expected!==undefined && offset>=expected) return result(true)
  }
  return result(false)
}

export function readVbrHistoryOwners(read:VbrReader, source:string, scope:string, signal:AbortSignal, revision?:VbrRevision, refresh=false, context?:Parameters<typeof readVbrPulseInventory>[5]) {
  return ownerCache.read(JSON.stringify([scope,revision]),async()=>{
    const load=(path:string)=>read(path,revision,signal)
    async function collection<T extends {id:string}>(path:string,schema:z.ZodType<T>):Promise<Collection<T>> {
      try { return await readOperationsCollection(load,path,schema,20000,undefined,true) }
      catch(error) { keepFailure(error,signal); return {data:[],available:false,complete:false} }
    }
    const [objects,jobs,backups]=await Promise.all([
      readVbrPulseInventory(read,source,scope,signal,refresh,context).catch(error=>{keepFailure(error,signal);return undefined}),
      readVbrOwnerJobs(load).catch(error=>{keepFailure(error,signal);return {data:[],available:false,complete:false}}),
      collection('/api/v1/backups',backupSchema),
    ])
    return collectVbrHistoryOwners(objects,jobs,backups)
  },signal,refresh)
}
