// Open Backup UI v1.4.0
import { isProtectionSession } from '../operations/model'
import { type HistoryMode } from './history'
import { checkVbrHistoryPage, vbrHistoryPageSchema, historyCategory } from './load-history'
import type { VbrHistoryOwners } from './vbr-history-owners'
import type { PulseHistoryPaging } from './summary'

export type VbrHistoryEligibility = VbrHistoryOwners & {parentIds?:ReadonlySet<string>; parentCategories?:ReadonlyMap<string,string>}
type Resolution = {eligibility:VbrHistoryEligibility; paging?:PulseHistoryPaging}
type Read = (path:string)=>Promise<unknown>
type Pinned = ReturnType<typeof newPin>

function newPin(scope:string, asOf:Date, load:()=>Promise<VbrHistoryOwners>, time:number) {
  return {scope,asOf,owners:load(),touched:time,allJobs:[] as string[],job:0,seen:new Set<string>(),parents:new Set<string>(),parentCategories:new Map<string,string>(),
    total:undefined as number|undefined,pages:0,skipped:0,failures:0,complete:false,pending:undefined as Promise<Resolution>|undefined}
}

// A task has its parent session ID. Reading the retained sessions by eligible job
// includes tasks of jobs that started before the selected range. No request per task.
export function createVbrHistoryEligibility(clock=Date.now, pagesPerBatch=4) {
  const pins=new Map<string,Pinned>()
  function drop(scope:string) {
    for(const [key,pin] of pins) if(pin.scope===scope) pins.delete(key)
  }
  async function collectParents(pin:Pinned, owners:VbrHistoryOwners, read:Read):Promise<Resolution> {
    const started=clock()
    if(!pin.allJobs.length) pin.allJobs=[...owners.jobIds].sort()
    function reply(paging?:PulseHistoryPaging):Resolution {
      return {eligibility:{...owners,parentIds:pin.parents,parentCategories:pin.parentCategories,available:owners.available && (pin.pages>0 || !owners.jobIds.size),
        complete:owners.complete && pin.complete && pin.skipped===0},paging}
    }
    for(let page=0;pin.job<pin.allJobs.length && page<pagesPerBatch;page++) {
      const job=pin.allJobs[pin.job], offset=pin.seen.size, limit=1000
      const query=new URLSearchParams({jobIdFilter:job,createdBeforeFilter:new Date(pin.asOf.getTime()+1).toISOString(),
        orderColumn:'CreationTime',orderAsc:'false',skip:String(offset),limit:String(limit)})
      try {
        const response=vbrHistoryPageSchema.parse(await read('/api/v1/sessions?'+query))
        const coverage=checkVbrHistoryPage(response,offset,pin.total,pin.seen,limit)
        if(!coverage) throw new Error('VBR parent-session pagination changed.')
        // Enforce the job ID locally on servers that return related session types.
        for(const row of response.data) {
          pin.seen.add(row.id)
          if(row.jobId===job && isProtectionSession(row)) {
            pin.parents.add(row.id)
            const category=historyCategory(row,owners.jobCategories?.get(job))
            if (category) pin.parentCategories.set(row.id,category)
          }
        }
        pin.pages++
        pin.failures=0
        pin.total=coverage.total
        if(!coverage.finished) {
          if(clock()-started>=4000) break
          continue
        }
      } catch(error) {
        if(error && typeof error==='object' && 'status' in error && [401,403].includes(Number(error.status))) {drop(pin.scope);throw error}
        pin.failures++
        if(pin.failures<3) return reply({scanned:pin.job,total:pin.allJobs.length,hasMore:true,retryAfterMs:pin.failures*1500})
        pin.skipped++
      }
      pin.job++
      pin.total=undefined
      pin.seen.clear()
      pin.failures=0
      if(clock()-started>=4000) break
    }
    pin.complete=pin.job>=pin.allJobs.length
    return reply(pin.complete ? undefined : {scanned:pin.job,total:pin.allJobs.length,hasMore:true})
  }
  return async (scope:string,asOf:Date,mode:HistoryMode,load:()=>Promise<VbrHistoryOwners>,read:Read):Promise<Resolution>=>{
    const key=scope+'|'+asOf.toISOString(),now=clock()
    for(const [id,pin] of pins) if(!pin.pending && now-pin.touched>60*60_000) pins.delete(id)
    let pin=pins.get(key)
    if(!pin) {
      if(pins.size>=96) {
        const idle=[...pins].filter(([,entry])=>!entry.pending).sort((a,b)=>a[1].touched-b[1].touched)
        if(!idle.length) throw new Error('VBR workload history is busy.')
        pins.delete(idle[0][0])
      }
      pin=newPin(scope,asOf,load,now)
      pins.set(key,pin)
    }
    pin.touched=now
    let owners
    try {owners=await pin.owners}
    catch(error) {pins.delete(key);throw error}
    if(mode==='jobs' || !owners.available) return {eligibility:owners}
    if(pin.complete) return {eligibility:{...owners,parentIds:pin.parents,parentCategories:pin.parentCategories,
      complete:owners.complete && pin.skipped===0,available:owners.available && (pin.pages>0 || !owners.jobIds.size)}}
    const active=pin
    return active.pending ??= collectParents(active,owners,read).finally(()=>{active.pending=undefined;active.touched=clock()})
  }
}
const shared=globalThis as typeof globalThis & {linkedVbrHistoryEligibility?:ReturnType<typeof createVbrHistoryEligibility>}
export const resolveVbrHistoryEligibility=shared.linkedVbrHistoryEligibility ??= createVbrHistoryEligibility()
