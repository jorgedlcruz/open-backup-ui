// Open Backup UI v1.4.0
import { historyWindow, type HistoryDays, type HistoryMode } from './history'
import { checkVbrHistoryPage, classifyVbrHistory, vbrHistoryPageSchema, vbrHistoryPath } from './load-history'
import { createHistoryTally, type PulseHistoryPaging, type PulseHistorySummary } from './summary'
import { TopologyRequestError } from '../topology/load'
import type { VbrHistoryEligibility } from './vbr-history-eligibility'

type Batch = {value:PulseHistorySummary; observedAt:string; ranges?:Partial<Record<HistoryDays,PulseHistorySummary>>; paging?:PulseHistoryPaging}
type Read = (path:string)=>Promise<unknown>
type Resolve = (now:Date)=>Promise<{eligibility:VbrHistoryEligibility;paging?:PulseHistoryPaging}>
const pageSize = 1000
const partialWarning = 'VBR session history is partial. Counts cover the loaded records only.'
const periods = [1,7,14,30] as const

function newScan(scope:string,mode:HistoryMode,now:Date,period:HistoryDays) {
  const window = historyWindow(period,now)
  return {
    now, window, path:vbrHistoryPath(mode,window), touched:now.getTime(), mode, scope, limit:pageSize, denied:undefined as Error|undefined,
    seen:new Set<string>(), total:undefined as number|undefined, failures:0,
    owners:undefined as string[]|undefined, owner:0, scanned:0,
    warnings:new Set<string>(), pending:undefined as Promise<Batch>|undefined,
    tallies:periods.filter(days=>days<=period).map(days=>({days, start:historyWindow(days,now).start, tally:createHistoryTally(mode,now.toISOString())})),
    eligibility:undefined as VbrHistoryEligibility|undefined,
  }
}
type Scan = ReturnType<typeof newScan>

// Each request owns only its batch of upstream reads. Closing a tab preserves the
// last accepted offset, with no detached reader or token kept by the checkpoint.
export function createVbrHistoryPager(clock = Date.now, pagesPerBatch = 2, batchMs = 4000) {
  const scans = new Map<string,Scan>()
  function state(scan:Scan, done:boolean, paging?:PulseHistoryPaging):Batch {
    const complete = done && !scan.warnings.size
    const warnings = [...scan.warnings, ...(!done ? [partialWarning] : [])]
    const totals=scan.tallies.map(({days,tally})=>[days,{...tally.summary(scan.eligibility?.available!==false && (done || scan.scanned>0),complete,warnings),
      ...(scan.eligibility ? {workloadLinked:true as const} : {})}] as const)
    return {value:totals[totals.length-1][1],observedAt:scan.now.toISOString(),paging,
      ...(complete ? {ranges:Object.fromEntries(totals.slice(0,-1))} : {})}
  }
  function progress(scan:Scan, hasMore:boolean,retryAfterMs?:number) {
    return state(scan,false,{scanned:scan.scanned,total:scan.owners ? undefined : scan.total,hasMore,retryAfterMs})
  }
  async function advance(key:string,scan:Scan,read:Read,resolve?:Resolve) {
    const start = clock()
    if(resolve && !scan.eligibility) {
      const {eligibility,paging}=await resolve(scan.now)
      if(paging?.hasMore) return state(scan,false,{...paging,preparing:true})
      scan.eligibility=eligibility
      if(!eligibility.complete) scan.warnings.add('Some VBR workload-to-job links could not be verified. Only confirmed job runs are shown.')
      if(!eligibility.available || !eligibility.jobIds.size || (scan.mode==='objects' && !eligibility.parentIds?.size)) {
        scans.delete(key)
        return state(scan,true)
      }
      // Filtering at the origin avoids a global offset over unrelated plug-in
      // traffic. Keep an independent cursor and expected total for each owner.
      if(scan.mode==='jobs') scan.owners=[...eligibility.jobIds].sort()
    }
    for (let page=0;page<pagesPerBatch;page++) {
      const offset=scan.seen.size
      const owner=scan.owners?.[scan.owner]
      const url=scan.path+'&skip='+offset+'&limit='+scan.limit+(owner ? '&jobIdFilter='+owner : '')
      let response
      try {
        response = vbrHistoryPageSchema.parse(await read(url))
      } catch (error) {
        // Authentication errors are handled by the caller's principal-scoped tombstone.
        const status=error && typeof error==='object' && 'status' in error ? Number(error.status) : 0
        if (status===401 || status===403) {
          for(const [id,entry] of scans) if(entry.scope===scan.scope) {
            entry.denied=new TopologyRequestError('Access to VBR history was denied.',status)
            scans.delete(id)
          }
          throw error
        }
        if(scan.denied) throw scan.denied
        // Older servers or slow task collections can reject the larger page.
        // Retry the same uncommitted offset with the standard collection size.
        scan.limit=200
        scan.failures++
        return progress(scan,scan.failures<3,scan.failures<3 ? scan.failures*2000 : undefined)
      }
      // Reject the whole page before updating any totals. Offset drift and duplicate
      // pages otherwise look like genuine successes after a delayed or retried request.
      if(scan.denied) throw scan.denied
      const coverage=checkVbrHistoryPage(response,offset,scan.total,scan.seen,scan.limit)
      if (!coverage) {
        scan.failures++
        const retry=scan.failures<3
        if (!retry) scans.delete(key)
        return progress(scan,retry,retry ? scan.failures*2000 : undefined)
      }
      const scoped=owner ? response.data.filter(row=>row.jobId===owner) : response.data
      const classified=classifyVbrHistory({data:scoped,available:true,complete:true},scan.mode,scan.window,scan.now,undefined,undefined,scan.eligibility)
      for (const row of classified.rows) {
        const timestamp=Date.parse(row.startedAt)
        for (const {start,tally} of scan.tallies) if(timestamp>=start) tally.add(row)
      }
      for(const warning of classified.warnings) scan.warnings.add(warning)
      for(const {id} of response.data) scan.seen.add(id)
      scan.scanned+=response.data.length
      scan.total=coverage.total
      scan.failures=0
      if (coverage.finished) {
        if(!scan.owners || ++scan.owner===scan.owners.length) {
          scans.delete(key)
          return state(scan,true)
        }
        scan.seen.clear()
        scan.total=undefined
      }
      if (clock()-start>=batchMs) break
    }
    return progress(scan,true)
  }
  return async (scope:string,mode:HistoryMode,read:Read,period:HistoryDays=30,resolve?:Resolve) => {
    const key=JSON.stringify([scope,mode,period]), now=clock()
    // Checkpoints contain counters and job outcomes, with no credentials or
    // logged-in reader. Release idle checkpoints across authenticated scopes.
    for(const [id,scan] of scans) if(!scan.pending && now-scan.touched>30*60_000) scans.delete(id)
    let scan=scans.get(key)
    if(!scan) {
      if(scans.size>=16) {
        const idle=[...scans].filter(([,entry])=>!entry.pending).sort((a,b)=>a[1].touched-b[1].touched)
        if(!idle.length) throw new Error('VBR history is busy. Retry shortly.')
        scans.delete(idle[0][0])
      }
      scan=newScan(scope,mode,new Date(now),period)
      scans.set(key,scan)
    }
    scan.touched=now
    if(scan.pending) return scan.pending
    const active=scan
    active.pending=advance(key,active,read,resolve).finally(()=>{active.pending=undefined;active.touched=clock()})
    return active.pending
  }
}

const shared=globalThis as typeof globalThis & {vbrPulseHistoryPager?:ReturnType<typeof createVbrHistoryPager>}
export const pageVbrPulseHistory=shared.vbrPulseHistoryPager ??= createVbrHistoryPager()
