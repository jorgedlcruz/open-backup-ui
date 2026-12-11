// Open Backup UI v1.5.0
import { cacheRefreshMs } from '../server/cache-settings'
import { randomUUID } from 'node:crypto'
import { isAbortedRead, isAuthorizationError } from '../recovery/catalog-cache'
import { TopologyRequestError } from '../topology/load'
import {
  HISTORY_LIMIT,diskCount,loadConfiguration,readHistoryPage,readSampleTasks,readWorkloadLog,sampleSessions,type Read,
} from './collect'
import type { DeploymentEvidence, DeploymentSession, DeploymentTaskLog,DeploymentJob } from './evidence-types'
import type { VmDiskReader } from '../server/vbr-read'
import { supportsVbrRevision, type VbrRevision } from '../vbr/view-requirements'

const WEEK=7*24*3600000
const MAX_SCOPES=12
const BATCH_SIZE=2
type Selection=Awaited<ReturnType<typeof readSampleTasks>>
type RunSample={run:DeploymentSession;proxyEvidence:boolean;selection?:Selection;nextTask:number;attempts:number}
type Snapshot={
  value:DeploymentEvidence;seen:Set<string>;offset:number;total:number|null
  historyFinished:boolean;historyFailures:number;work:RunSample[];nextRun:number
  diskQueue:DeploymentJob['explicitVMs'][];diskPosition:number
}
type CachedLog={value:DeploymentTaskLog;observedAt:number}
type Entry={
  snapshot?:Snapshot;pending?:Promise<DeploymentEvidence>;lastUse:number;retryAt:number
  logs:Map<string,CachedLog>
}
type ReadOptions={enrich?:boolean;refresh?:boolean;getRevision?:()=>Promise<VbrRevision>}
function forbidden(error:unknown) {return isAuthorizationError(error) && error instanceof Error && 'status' in error && error.status===403}
function checkError(error:unknown,signal:AbortSignal) {
  signal.throwIfAborted()
  if (isAuthorizationError(error) || isAbortedRead(error)) throw error
}
function warn(snapshot:Snapshot,message:string) {
  if (!snapshot.value.warnings.includes(message)) snapshot.value.warnings.push(message)
}
function prepareSamples(snapshot:Snapshot) {
  const chosen=sampleSessions(snapshot.value.sessions,snapshot.value.jobs)
  snapshot.work=chosen.selected.map(run=>({run,proxyEvidence:chosen.priority.has(run.id),nextTask:0,attempts:0}))
  snapshot.value.coverage.eligibleSessions=chosen.eligible
  snapshot.value.coverage.limited ||= chosen.eligible>chosen.selected.length
}
async function history(snapshot:Snapshot,read:Read,signal:AbortSignal,firstPage?:PromiseSettledResult<Awaited<ReturnType<typeof readHistoryPage>>>) {
  const {value}=snapshot
  try {
    if (firstPage?.status==='rejected') throw firstPage.reason
    const page=firstPage?.value ?? await readHistoryPage(read,value.from,value.asOf,snapshot.offset)
    signal.throwIfAborted()
    if (page.ids.some(id=>snapshot.seen.has(id)) || (snapshot.total!==null && snapshot.total!==page.total)) {
      snapshot.historyFinished=true
      value.coverage.limited=true
      warn(snapshot,'VBR session pagination changed during collection. The calendar shows the verified portion of this window.')
    } else {
      page.ids.forEach(id=>snapshot.seen.add(id))
      value.sessions.push(...page.sessions)
      snapshot.offset=page.next
      snapshot.total=page.total
      snapshot.historyFailures=0
      value.coverage.sessionsComplete=page.done
      snapshot.historyFinished=page.done || page.next>=HISTORY_LIMIT
      if (!page.done && snapshot.historyFinished) {
        value.coverage.limited=true
        warn(snapshot,'Session history reached its bounded read limit. Counts describe the loaded portion of the last seven days.')
      }
    }
  } catch(error) {
    if (!forbidden(error)) checkError(error,signal)
    snapshot.historyFailures+=forbidden(error) ? 2 : 1
    if (snapshot.historyFailures<2) return
    value.coverage.failedReads++
    snapshot.historyFinished=true
    warn(snapshot,'Some session history could not be read. Counts and recommendations use the sessions VBR returned.')
  }
  if (snapshot.historyFinished) prepareSamples(snapshot)
}
async function createSnapshot(read:Read,sourceName:string,now:number,signal:AbortSignal,readDisks?:VmDiskReader,getRevision?:ReadOptions['getRevision']) {
  const from=new Date(now-WEEK).toISOString(), asOf=new Date(now).toISOString()
  const [configResult, firstPage]=await Promise.allSettled([loadConfiguration(read),readHistoryPage(read,from,asOf,0)])
  if (configResult.status==='rejected') throw configResult.reason
  const config=configResult.value
  signal.throwIfAborted()
  const value:DeploymentEvidence={sourceName,asOf,from,snapshotVersion:randomUUID(),
    jobs:config.jobs,proxies:config.proxies,scheduleTimeZone:config.scheduleTimeZone,sessions:[],taskLogs:[],warnings:[],coverage:{
      jobsComplete:config.jobsComplete,proxiesComplete:config.proxiesComplete,sessionsComplete:false,eligibleSessions:0,
      sampledSessions:0,eligibleTasks:0,inspectedTasks:0,failedReads:0,hasMore:true,limited:false,
    }}
  const byVm=new Map<string,DeploymentJob['explicitVMs']>()
  const revision = readDisks && getRevision && config.jobs.some(job=>job.platform==='VMware' && job.explicitVMs.length)
    ? await getRevision().catch(error=>{checkError(error,signal);return undefined}) : undefined
  const hasDiskInventory = readDisks && (!revision || supportsVbrRevision(revision,'1.3-rev2'))
  for (const job of value.jobs) {
    if (!hasDiskInventory || job.platform!=='VMware') continue
    for (const vm of job.explicitVMs) {
      const key=JSON.stringify([vm.host.toLowerCase(),vm.id])
      const copies=byVm.get(key)??[]
      copies.push(vm)
      byVm.set(key,copies)
    }
  }
  const snapshot:Snapshot={value,seen:new Set(),offset:0,total:null,historyFinished:false,historyFailures:0,work:[],nextRun:0,
    diskQueue:[...byVm.values()].slice(0,100),diskPosition:0}
  if (byVm.size>snapshot.diskQueue.length) {
    value.coverage.limited=true
    warn(snapshot,'Virtual disk inventory is limited to the first 100 directly assigned VMware VMs.')
  }
  if (!config.jobsComplete) warn(snapshot,'Job configuration or current job states are incomplete. Some schedules and VM selections are unavailable.')
  if (!config.proxiesComplete) warn(snapshot,'Proxy configuration or runtime states are incomplete. Available slots are based on verified proxies.')
  await history(snapshot,read,signal,firstPage)
  if (!config.available && !snapshot.seen.size && !value.coverage.sessionsComplete)
    throw new TopologyRequestError('Deployment information could not be read from this VBR source.',502)
  value.coverage.hasMore=!snapshot.historyFinished || snapshot.work.length>0 || snapshot.diskQueue.length>0
  return snapshot
}
async function sample(item:RunSample,snapshot:Snapshot,entry:Entry,read:Read,signal:AbortSignal,clock:()=>number) {
  const {coverage}=snapshot.value
  try {
    if (!item.selection) {
      const selection=await readSampleTasks(read,item.run,item.proxyEvidence)
      signal.throwIfAborted()
      item.selection=selection
      item.attempts=0
      coverage.sampledSessions++
      coverage.eligibleTasks+=selection.total
      coverage.limited ||= selection.limited
    }
    // At most one workload log per session in this batch, even when its task list is large.
    const task=item.selection.tasks[item.nextTask]
    if (!task) return true
    const key=[item.run.id,task.id,task.endTime].join('/')
    let log=entry.logs.get(key)?.value
    if (!log) {
      log=await readWorkloadLog(read,item.run,task)
      signal.throwIfAborted()
      if (task.endTime && log.complete) {
        entry.logs.set(key,{value:log,observedAt:clock()})
        if (entry.logs.size>256) entry.logs.delete(entry.logs.keys().next().value!)
      }
    }
    snapshot.value.taskLogs.push(log)
    coverage.inspectedTasks++
    coverage.limited ||= !log.complete
    item.nextTask++
    item.attempts=0
  } catch(error) {
    if (!forbidden(error)) checkError(error,signal)
    item.attempts+=forbidden(error) ? 2 : 1
    if (item.attempts<2) return false
    coverage.failedReads++
    warn(snapshot,'Some sampled workload logs could not be verified. The analysis uses only the available task evidence.')
    if (!item.selection) return true
    item.nextTask++
    item.attempts=0
  }
  return item.nextTask>=item.selection.tasks.length
}
async function advance(snapshot:Snapshot,entry:Entry,read:Read,signal:AbortSignal,clock:()=>number,readDisks?:VmDiskReader) {
  if (readDisks && snapshot.diskPosition<snapshot.diskQueue.length) {
    const groups=snapshot.diskQueue.slice(snapshot.diskPosition,snapshot.diskPosition+BATCH_SIZE)
    const counts=await Promise.all(groups.map(async group=>{
      try {return diskCount(await readDisks(group[0]))}
      catch(error) {
        if (!forbidden(error)) checkError(error,signal)
        snapshot.value.coverage.failedReads++
        warn(snapshot,'Disk inventory is unavailable for some directly assigned VMs.')
        return null
      }
    }))
    signal.throwIfAborted()
    groups.forEach((group,i)=>group.forEach(vm=>{vm.diskCount=counts[i]}))
    snapshot.diskPosition+=groups.length
  }
  if (!snapshot.historyFinished) {
    await history(snapshot,read,signal)
  } else {
    const start=snapshot.nextRun
    const items=snapshot.work.slice(start,start+BATCH_SIZE)
    const done=await Promise.all(items.map(item=>sample(item,snapshot,entry,read,signal,clock)))
    // Defer further logs for a multi-VM run until other jobs have provided samples.
    snapshot.nextRun+=items.length
    items.forEach((item,i)=>{if (!done[i]) snapshot.work.push(item)})
  }
  snapshot.value.coverage.hasMore=!snapshot.historyFinished || snapshot.nextRun<snapshot.work.length || snapshot.diskPosition<snapshot.diskQueue.length
  return snapshot.value
}
export function createDeploymentCache(clock=Date.now,interval=cacheRefreshMs) {
  const entries=new Map<string,Entry>()
  return async (key:string,sourceName:string,read:Read,signal:AbortSignal,options:ReadOptions={},readDisks?:VmDiskReader):Promise<DeploymentEvidence>=>{
    signal.throwIfAborted()
    const now=clock()
    let entry=entries.get(key)
    if (!entry) {
      if(entries.size>=MAX_SCOPES) {
        const oldest=[...entries].filter(([,state])=>!state.pending).sort((a,b)=>a[1].lastUse-b[1].lastUse)[0]
        if (!oldest) throw new TopologyRequestError('Deployment insights is busy. Retry shortly.',503)
        entries.delete(oldest[0])
      }
      entry={lastUse:now,retryAt:0,logs:new Map()}
      entries.set(key,entry)
    }
    const state=entry
    state.lastUse=now
    const saved=state.snapshot
    const expired=!!saved && now-Date.parse(saved.value.asOf)>=interval()
    if (saved && !options.refresh && !options.enrich) {
      if (expired && now>=state.retryAt) return {...saved.value,coverage:{...saved.value.coverage,hasMore:true}}
      return saved.value
    }
    if (state.pending) return state.pending
    if (saved && !options.refresh && !saved.value.coverage.hasMore && (!expired || now<state.retryAt)) return saved.value
    const work=async()=>{
      try {
        if (!saved || options.refresh || expired && now>=state.retryAt) {
          const result=await createSnapshot(read,sourceName,now,signal,readDisks,options.getRevision)
          state.snapshot=result
          state.retryAt=0
          // Revalidate mutable schedules, inventory and parent task membership at each interval.
          // A completed task's finished log is immutable. An explicit Refresh bypasses it.
          for (const [id,log] of state.logs) if (options.refresh || now-log.observedAt>=WEEK) state.logs.delete(id)
          return result.value
        }
        const value=await advance(saved,state,read,signal,clock,readDisks)
        value.snapshotVersion=randomUUID()
        return value
      } catch(error) {
        if (isAuthorizationError(error)) entries.delete(key)
        checkError(error,signal)
        if (!saved) throw error
        state.retryAt=now+30_000
        warn(saved,'The last refresh failed. The previous observation is displayed with its original timestamp.')
        saved.value.snapshotVersion=randomUUID()
        return saved.value
      }
    }
    state.pending=work().finally(()=>{state.pending=undefined})
    return state.pending
  }
}
const shared=globalThis as typeof globalThis & {deploymentEvidenceCache?:ReturnType<typeof createDeploymentCache>}
export const readDeploymentInsights=shared.deploymentEvidenceCache ??= createDeploymentCache()
