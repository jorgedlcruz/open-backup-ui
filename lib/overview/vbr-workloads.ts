// Open Backup UI v1.4.0
import { z } from 'zod'
import { readOperationsCollection } from '../operations/load'
import { loadProtectedData } from '../protected-data/load'
import { rowsFrom, type Row, type Snapshot } from '../protected-data/model'
import { validId } from '../investigation/model'
import { TopologyRequestError } from '../topology/load'
import { normalizeVbrPlatform } from '../vbr/platform'
import type { VbrReader } from '../server/vbr-read'
import { protectedVbrKinds, vbrKind, vbrScopeLabel } from './inventory'
import { assess, scheduleDays, timestamp, type Assignment, type PulseSchedule, type PulseWorkload, type PulseWorkloads } from './workloads'

const string=z.string().nullish(), flag=z.boolean().nullish()
const vm=z.object({type:string,platform:string,hostName:string,name:string,objectId:string})
const schedule=z.object({runAutomatically:flag,daily:z.object({isEnabled:flag,dailyKind:string,days:z.array(z.string()).nullish(),localTime:string}).nullish(),
  monthly:z.object({isEnabled:flag}).nullish(), afterThisJob:z.object({isEnabled:flag}).nullish(), backupWindow:z.object({isEnabled:flag}).nullish(),
  periodically:z.object({isEnabled:flag,frequency:z.number().nullish(),periodicallyKind:string,backupWindow:z.object({days:z.array(z.object({hours:string})).nullish()}).nullish()}).nullish()})
const jobSchema=z.object({id:z.string().uuid(),name:z.string(),type:string,isDisabled:flag,schedule:schedule.nullish(),
  virtualMachines:z.object({includes:z.array(vm).nullish(),excludes:z.object({vms:z.array(vm).nullish()}).nullish()}).nullish(),
  objects:z.array(z.object({fileServerId:string,path:string})).nullish().catch(undefined)})
const stateSchema=z.object({id:z.string().uuid(),nextRun:string,lastRun:string,status:string})
const pointSchema=z.object({id:z.string().uuid(),backupId:string,creationTime:string,platformName:string})
type Job = z.infer<typeof jobSchema>
type VM = z.infer<typeof vm>
type State = z.infer<typeof stateSchema>
type Point = z.infer<typeof pointSchema>
const norm=(s?:string|null)=>(s||'').toLowerCase()
const platform=(s?:string|null)=>norm(s)==='vsphere'?'VMware':norm(s)==='hyperv'?'HyperV':normalizeVbrPlatform(s)||''
const scope=(i:VM)=>JSON.stringify([platform(i.platform),norm(i.hostName),norm(i.objectId)])

// The donut and its directory count distinct object IDs with a confirmed retained
// point. This pass needs only the shared inventory. The ordinary directory adds
// schedules, current assignments and point history separately.
export function protectedVbrWorkloads(snapshot:Snapshot, category?:string, now=Date.now()):PulseWorkloads {
  const inventory=rowsFrom(snapshot), kinds=protectedVbrKinds(inventory)
  const copiesById=new Map<string,Row[]>(), missingCounts=new Set<string>()
  for (const row of inventory) {
    const id=row.object.id, kind=kinds.get(id)
    if (!kind && row.points===null) missingCounts.add(id)
    if (!kind || category && kind.category!==category || row.points===0) continue
    const copies=copiesById.get(id)
    if (copies) copies.push(row)
    else copiesById.set(id,[row])
  }
  const rows:PulseWorkload[]=[]
  for (const [id,copies] of copiesById) {
    const kind=kinds.get(id)!, name=copies.find(copy=>copy.object.name)?.name ?? id
    const dates=copies.map(copy=>copy.latest?.state==='verified' ? timestamp(copy.latest.creationTime) ?? NaN : NaN)
    const latest=dates.every(date=>date<=now) ? Math.max(...dates) : null
    // When the newest copy is unknown, a last producing job is still unambiguous
    // if every possible copy explicitly reports the same owner.
    const candidates=latest===null ? copies : copies.filter((_,i)=>dates[i]===latest)
    const owners=new Set(candidates.map(copy=>norm(copy.backup?.jobId || copy.object.jobId)))
    const owner=owners.size===1 ? [...owners][0] : undefined
    const jobName=owner && candidates.find(copy=>norm(copy.object.jobId)===owner && copy.object.jobName)?.object.jobName
    rows.push({id,key:'vbr:'+id,aliases:[...new Set([id,...copies.flatMap(copy=>copy.object.objectId ? [copy.object.objectId] : [])])],
      platform:'vbr',name,type:vbrScopeLabel(kind.category),category:kind.category,subtype:kind.subtype,subtypeLabel:vbrScopeLabel(kind.category,kind.subtype),
      protected:true,lastProtection:latest===null ? null : new Date(latest).toISOString(),status:'unknown',dueAt:null,jobs:[],
      ...(validId(owner) ? {lastBackupJob:{id:owner,name:jobName || owner,href:'/vbr/jobs/'+encodeURIComponent(owner)}} : {}),
      objectHref:'/vbr/protected-data/restore-points?'+new URLSearchParams({objectId:id,name})})
  }
  const warnings:string[]=[]
  if (!snapshot.objectsComplete || snapshot.previousInventoryAt) warnings.push('VBR returned an incomplete protected workload inventory.')
  if (missingCounts.size) warnings.push(missingCounts.size===1 ? 'One workload has an unknown restore point count.' : `${missingCounts.size} workloads have an unknown restore point count.`)
  return {asOf:snapshot.previousInventoryAt || snapshot.fetchedAt,rows,complete:!warnings.length,warnings}
}

export function vbrSchedule(job: Job,state?: State): PulseSchedule|null {
  const s=job.schedule
  if(job.isDisabled!==false || !s?.runAutomatically || !state?.nextRun || ['Running','Starting','Stopping','Disabled'].includes(state.status||'') ||
    s.monthly?.isEnabled || s.afterThisJob?.isEnabled || s.backupWindow?.isEnabled)return null
  const anchor={anchor:state.nextRun,lastRun:state.lastRun}
  if(s.daily?.isEnabled && !s.periodically?.isEnabled && s.daily.localTime) {
    const days=scheduleDays(s.daily.dailyKind,s.daily.days)
    return days.length?{...anchor,mode:'daily',days,wallTime:s.daily.localTime}:null
  }
  const p=s.periodically
  if(!p?.isEnabled || s.daily?.isEnabled || !p.frequency || !['hours','minutes'].includes(norm(p.periodicallyKind)))return null
  if(p.backupWindow && !(p.backupWindow.days?.length===7 && p.backupWindow.days.every(d=>/^1(?:,1){23}$/.test(d.hours||''))))return null
  return {...anchor,mode:'periodic',minutes:p.frequency*(norm(p.periodicallyKind)==='hours'?60:1)}
}

export async function loadVbrWorkloads(raw:VbrReader,source:string,now=new Date(),cached?:Snapshot):Promise<PulseWorkloads> {
  const snapshot=cached || await loadProtectedData(raw,source,false,now,false)
  const revision = snapshot.apiRevision==='1.3-rev0' || snapshot.apiRevision==='1.3-rev2' ? snapshot.apiRevision:'1.3-rev1'
  const read=(path:string)=>raw(path,revision)
  function optionalError(e:unknown) {
    if (e instanceof TopologyRequestError && e.status === 401) throw e
    if (e instanceof Error && (e.name === 'AbortError' || e.name === 'TimeoutError')) throw e
  }
  async function collect<T extends {id:string}>(path:string,schema:z.ZodType<T>) {
    try { return await readOperationsCollection(read,path,schema,1000,undefined,true) }
    catch(e){optionalError(e);return {data:[] as T[],available:false,complete:false}}
  }
  const [jobs,states,backups]=await Promise.all([collect('/api/v1/jobs',jobSchema),collect('/api/v1/jobs/states',stateSchema),
    collect('/api/v1/backups',z.object({id:z.string().uuid(),jobId:string}))])
  const jobStates = new Map(states.data.map(s=>[norm(s.id),s]))
  const jobsById=new Map(jobs.data.map(j=>[norm(j.id),j]))
  const backupJobs = new Map(backups.data.map(b=>[norm(b.id),norm(b.jobId)]))
  const inventory=rowsFrom(snapshot), kinds=protectedVbrKinds(inventory)
  const byId=new Map<string,typeof inventory>()
  const missingNativeIds = new Set<string>()
  for (const row of inventory) {
    if (!row.object.objectId && row.object.platformName) missingNativeIds.add(row.object.platformName)
    const records = byId.get(row.object.id) || []
    records.push(row)
    byId.set(row.object.id, records)
  }
  const results:PulseWorkload[]=[], byNative=new Map<string,PulseWorkload[]>(), parents=new Map<string,Set<string>>(), evidence=new Set<string>()
  let unresolved=0
  const list=[...byId.entries()]
  let index=0
  async function worker() {
    while(index<list.length) {
      const pos=index++,[id,copies]=list[pos],obj=copies[0].object,kind=kinds.get(id)||vbrKind(obj)
      const retained=copies.some(r=>r.points!==null && r.points>0)?true:copies.every(r=>r.points===0)?false:null
      const jobsForObject=new Set(copies.flatMap(r=>[norm(r.object.jobId),norm(r.backup?.jobId),backupJobs.get(norm(r.object.backupId))||'']).filter(Boolean))
      let points:Point[]=[], known=false
      if(pos<150) {
        try {
          const response=z.object({data:z.array(pointSchema),pagination:z.object({total:z.number().optional()}).optional()}).parse(
            await read('/api/v1/backupObjects/'+encodeURIComponent(id)+'/restorePoints?skip=0&limit=30&orderColumn=CreationTime&orderAsc=false'))
          points = response.data.filter(point => {
            const created = timestamp(point.creationTime)
            const platformMatches = !obj.platformName || !point.platformName || norm(normalizeVbrPlatform(obj.platformName)) === norm(normalizeVbrPlatform(point.platformName))
            return platformMatches && created !== null && created <= now.getTime()
          })
          const newestFirst = points.every((point,i) => i === 0 || timestamp(point.creationTime)! <= timestamp(points[i-1].creationTime)!)
          const consistentCount = points.length > 0 ? retained !== false : retained === false && !response.pagination?.total
          known = points.length === response.data.length && points.length <= 30 && newestFirst && consistentCount
          for (const point of points) {
            const owner = backupJobs.get(norm(point.backupId))
            if (owner) jobsForObject.add(owner)
          }
        }catch(e){optionalError(e)}
      }
      const native=copies.flatMap(r=>r.object.objectId?[r.object.objectId]:[]), aliases=[...new Set([id,...native])]
      const row:PulseWorkload={id,key:'vbr:'+id,aliases,pointIds:points.map(p=>p.id),platform:'vbr',name:copies[0].name,
        type:vbrScopeLabel(kind.category),category:kind.category,subtype:kind.subtype,subtypeLabel:vbrScopeLabel(kind.category,kind.subtype),protected:retained,
        lastProtection:known && points.length ? points[0].creationTime ?? null : null,
        objectHref:'/vbr/protected-data/restore-points?'+new URLSearchParams({objectId:id,name:copies[0].name}),jobs:[],status:'unknown',dueAt:null}
      if(known && points[0]?.backupId) {
        const j=jobsById.get(backupJobs.get(norm(points[0].backupId))||'')
        if(j)row.lastBackupJob={id:j.id,name:j.name,href:'/vbr/jobs/'+encodeURIComponent(j.id)}
      }
      if(known && !snapshot.previousInventoryAt)evidence.add(row.key);else unresolved++
      parents.set(row.key,jobsForObject)
      for (const alias of new Set(native)) {
        const key = kind.subtype + '|' + norm(alias)
        const group = byNative.get(key) || []
        group.push(row)
        byNative.set(key,group)
      }
      results.push(row)
    }
  }
  await Promise.all(Array.from({length:Math.min(4,list.length)},worker))
  const assignments=new Map<string,Assignment[]>(), missing=new Map<string,PulseWorkload>()
  const add=(row:PulseWorkload,owner:Assignment)=>{const a=assignments.get(row.key)||[];a.push(owner);assignments.set(row.key,a)}
  const managerScopes=new Map<string,Set<string>>()
  for (const job of jobs.data) {
    for (const item of job.virtualMachines?.includes || []) {
      const key = platform(item.platform) + '|' + norm(item.objectId)
      const scopes = managerScopes.get(key) || new Set()
      scopes.add(norm(item.hostName))
      managerScopes.set(key,scopes)
    }
  }
  let unmapped=0
  for(const job of jobs.data) {
    if(job.isDisabled!==false || !job.name)continue
    const assignment:Assignment={job:{id:job.id,name:job.name,href:'/vbr/jobs/'+encodeURIComponent(job.id)},schedule:vbrSchedule(job,jobStates.get(norm(job.id)))}
    const machines=job.virtualMachines
    if(machines?.includes) {
      const excludes=machines.excludes?.vms||[]
      for(const item of machines.includes) {
        if(norm(item.type)!=='virtualmachine' || !item.objectId || !item.hostName) {unmapped++;continue}
        if(excludes.some(x=>scope(x)===scope(item)))continue
        if(excludes.some(x=>norm(x.type)!=='virtualmachine')){unmapped++;continue}
        const kind=platform(item.platform),lookup=kind+'|'+norm(item.objectId),hits=byNative.get(lookup)||[]
        const workload = hits.length === 1 ? hits[0] : null
        const sameManager = workload && (byId.get(workload.id) || []).some(copy =>
          norm(copy.object.path).split(/[\\/]/).filter(Boolean)[0] === norm(item.hostName))
        if (workload && managerScopes.get(lookup)?.size === 1 && (sameManager || parents.get(workload.key)?.has(norm(job.id)))) {
          add(workload,assignment)
        } else if(!hits.length && snapshot.objectsComplete && !snapshot.previousInventoryAt && !missingNativeIds.has(kind)) {
          const key='vbr:selected:'+scope(item)
          let row=missing.get(key)
          if (!row) {
            const selection=vbrKind({platformName:kind,type:'VM',viType:undefined})
            row = {
              id:item.objectId, key, aliases:[item.objectId], platform:'vbr', name:item.name || item.objectId,
              type:vbrScopeLabel(selection.category), category:selection.category, subtype:selection.subtype, protected:false, lastProtection:null,
              objectHref:null,jobs:[],status:'unknown',dueAt:null,
            }
            missing.set(key,row)
            results.push(row)
            evidence.add(key)
          }
          add(row,assignment)
        }else unmapped++
      }
    } else if(job.objects?.length) {
      for(const row of results){
        if(!parents.get(row.key)?.has(norm(job.id)))continue
        if((byId.get(row.id)||[]).some(r=>job.objects!.some(o=>o.fileServerId && norm(o.fileServerId)===norm(r.object.fileServerId) &&
            (!o.path || norm(o.path)===norm(r.object.path)))))add(row,assignment)
      }
    } else unmapped++
  }
  let unknown=0
  for(const r of results){
    const priorRun=(byId.get(r.id)||[]).some(copy=>copy.object.lastRunFailed===false)
    assess(r,assignments.get(r.key)||[],r.protected===false && !priorRun,evidence.has(r.key),now.getTime())
    if(r.status==='unknown')unknown++
  }
  const warnings:string[]=[]
  if(!snapshot.objectsComplete || snapshot.previousInventoryAt)warnings.push('VBR returned an incomplete protected workload inventory.')
  if(!jobs.complete || !states.complete || !backups.complete)warnings.push('Some VBR job definitions, schedules or backup owners could not be verified.')
  if(unmapped)warnings.push('Some job selections use containers, agents or identities that cannot be matched to individual workloads.')
  if(unresolved)warnings.push('Some workloads have incomplete recovery-point evidence. Dates and outcomes are shown only when available.')
  if(unknown)warnings.push('Some workloads have no verifiable enabled schedule or current assignment.')
  return {asOf:now.toISOString(),rows:results,complete:!warnings.length,warnings}
}
