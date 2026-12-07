// Open Backup UI v1.4.0
import { z } from 'zod'
import { normalizeVbrPlatform } from '../vbr/platform'
import { pluginPlatforms } from './platforms'
import { rowsFrom, type Snapshot } from '../protected-data/model'
import type { OperationJob } from '../operations/model'
import { jobRun, type CatalogJob } from './model'
import { isRecordedRun } from './cloud-runs'
import type { RecoverySend } from '../server/vbr-recovery'
export type PluginCard={ key:string; name:string; configured:boolean|null; protectedCount:number|null; partial:boolean; cloudHistoryUnavailable:boolean; lastJob:CatalogJob|null }
export type PluginAccess={ send:RecoverySend; origin:string }
export async function readRegisteredServerTypes(send:RecoverySend) {
  const summary = await send('/private-api/v1/vbrinfo/summary')
  return z.object({managedServers:z.array(z.string())}).parse(summary).managedServers
}
export async function readExtensions(access?:PluginAccess) {
  if(!access)return null
  try{
    const data=await access.send('/private-api/v1/vbrinfo/extensions')
    return z.object({data:z.array(z.object({type:z.string()}))}).parse(data).data.map(e=>e.type)
  }catch{return null}
}
export function pluginCards(extensions:string[]|null,snapshot:Snapshot,jobs:OperationJob[],servers:{type:string}[],complete:boolean,cloudRuns:ReadonlyMap<string,CatalogJob>|null=new Map(),now=Date.now()):PluginCard[]{
  const rows=rowsFrom(snapshot)
  return pluginPlatforms.flatMap(p=>{
    const registered=servers.some(s=>p.servers.includes(s.type))
    if(!extensions?.includes(p.extension) && !registered)return []
    const platform=normalizeVbrPlatform(p.platform)
    const compatible=rows.filter(row=>row.object.platformName===platform)
    const protectedIds=new Set(compatible.filter(r=>(r.points||0)>0).map(r=>r.object.id))
    const ambiguous=p.extension==='Xen' && (compatible.length>0 || jobs.some(j=>j.type===p.job))
    const partial=ambiguous || !snapshot.objectsComplete || !!snapshot.previousInventoryAt || compatible.some(r=>r.points===null&&!protectedIds.has(r.object.id))
    const ids=new Set(compatible.map(r=>(r.backup?.jobId||r.object.jobId)?.toLowerCase()).filter(Boolean))
    const last=ambiguous ? undefined : jobs.filter(j=>(j.type===p.job || ids.has(j.id.toLowerCase())) && isRecordedRun(j.lastRun,now))
      .sort((a,b)=>Date.parse(b.lastRun!)-Date.parse(a.lastRun!) || a.id.localeCompare(b.id))[0]
    const job = last ? jobRun(last.id,last.name,last.lastRun!,last.lastResult) : null
    const policy = cloudRuns?.get(p.key)
    const lastJob = policy && (!job || Date.parse(policy.date)>=Date.parse(job.date)) ? policy : job
    const cloudHistoryUnavailable = cloudRuns===null && ['aws','azure','gcp'].includes(p.key)
    return [{key:p.key,name:p.name,configured:registered || (complete?false:null),protectedCount:ambiguous || partial && !protectedIds.size ? null : protectedIds.size,partial,
      cloudHistoryUnavailable,lastJob}]
  })
}
