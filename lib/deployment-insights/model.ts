// Open Backup UI v1.4.0
import type { DeploymentEvidence, DeploymentJob, DeploymentProxy, DeploymentSession } from './evidence-types'
import { timestamp } from '../overview/workloads'
import { DAY, MINUTE, scheduledStarts } from './schedule'
import { mergedIntervals, peakConcurrency, quieterStart, type Interval } from './overlap'
import { observeTask, proxyNames, reportedRate, reportedStage } from './task-observations'
import { sessionStageLoad, type StageLoad } from './stage-load'
import { deploymentPath, deploymentPaths, historicalPath, type DeploymentPath } from './workload-path'
export type { DeploymentPath } from './workload-path'

export type TransportMode = 'SAN' | 'HotAdd' | 'NBD'
export type BottleneckStage = 'Source' | 'Proxy' | 'Network' | 'Target'
export type Measurement = { count:number; median:number|null; p90:number|null }
export type TransportSummary = { mode:TransportMode; tasks:number; runs:number; ratedRuns:number; rateBasis:'task'|'disk'; rate:Measurement }
export type StageSummary = { stage:BottleneckStage; runs:number }
export type BusySummary = {stage:BottleneckStage;busy:Measurement}
type TimedDisk = {proxyId:string;jobId:string;taskId:string;ranges:Interval[]}
export type WindowProxyActivity = {id:string;name:string;slots:number|null;peakObservedSlots:number|null;sampledDisks:number;sampledTasks:number}
export type CalendarRun = {
  jobId:string; jobName:string; sessionId:string|null; start:string; end:string|null; result:string|null
}
export type SessionPerformance = {
  transfers:{proxy:string|null;mode:TransportMode|null}[]; rate:number|null; inspected:number
}
export type ActualRun = CalendarRun & { sessionId:string; path:DeploymentPath; stage:BottleneckStage|null; stageLoad?:StageLoad; performance?:SessionPerformance }
export type Recommendation = {
  kind:'reschedule'|'proxy'|'infrastructure'|'source'|'network'|'target'
  jobId:string; jobName:string; sessionId:string|null; path:DeploymentPath
  basis?:'queue'|'bottleneck'
  capacity?:{additionalSlots:number;disks:number;fromWaves:number;toWaves:number}
  currentUtcMinute?:number; suggestedUtcMinute?:number
  overlapBeforeMinutes?:number; overlapAfterMinutes?:number; samples:number
}
export type DeploymentJobInsight = {
  id:string; name:string; type:string; platform:string|null; path:DeploymentPath; scheduled:boolean; scheduleProjected:boolean
  vmCount:number; vmCountComplete:boolean; diskCount:number|null; diskCountComplete:boolean
  eligibleSlots:number|null; slotsComplete:boolean
  runs:number; durations:Measurement; rate:Measurement; rateBasis:'reported'|'effective'
  speedSeries:{ at:string; bytesPerSecond:number; sessionId:string }[]
  sampledTasks:number; observedDisks:number; proxyWaitTasks:number; infrastructureWaitTasks:number
  waitSessions:number; evidenceSessionId:string|null
  bottlenecks:StageSummary[]; stageBusy:BusySummary[]; transports:TransportSummary[]
}
export type DeploymentPathInsight = {
  path:DeploymentPath; jobs:number; runs:number; sampledTasks:number; proxyWaitTasks:number; infrastructureWaitTasks:number
  stageBusy:BusySummary[]; bottlenecks:StageSummary[]; rateBasis:'reported'|'effective'; rate:Measurement
}
export type DeploymentInsights = {
  from:string; asOf:string; sourceName:string
  jobs:DeploymentJobInsight[]; paths:DeploymentPathInsight[]; proxies:DeploymentEvidence['proxies']
  proxyActivity:{id:string;name:string;tasks:number;disks:number;peakObservedSlots:number|null;slots:number|null}[]
  timedDisks:TimedDisk[]
  calendar:{ scheduled:CalendarRun[]; actual:ActualRun[]; anchoredTime:boolean }
  coverage:DeploymentEvidence['coverage']; warnings:string[]
  totals:{
    jobs:number; runs:number; vms:number; vmCountComplete:boolean; disks:number|null; diskCountComplete:boolean
    onlineProxies:number; slots:number|null; slotsComplete:boolean
    proxyWaitTasks:number; infrastructureWaitTasks:number; peakConcurrentJobs:number; rate:Measurement; rateBasis:'reported'|'effective'
  }
  transports:TransportSummary[]; bottlenecks:StageSummary[]; stageBusy:BusySummary[]; recommendations:Recommendation[]
}
export type DeploymentScenario = {
  slots:{ current:number; proposed:number; disks:number; currentWaves:number; proposedWaves:number }|null
  transport:{ current:TransportMode; proposed:TransportMode; currentRate:number; proposedRate:number; relativeTransferTime:number; source:'observed'|'assumed' }|null
}

const modes:TransportMode[]=['SAN','HotAdd','NBD']
const stages:BottleneckStage[]=['Source','Proxy','Network','Target']
type ObservedTask=ReturnType<typeof observeTask>
function sessionPerformance(tasks:ObservedTask[],rate:number|null):SessionPerformance {
  const transfers=new Map<string,SessionPerformance['transfers'][number]>()
  function add(proxy:string|null,mode:TransportMode|null) {
    const key=JSON.stringify([proxy?.toLowerCase(),mode])
    if (!transfers.has(key)) transfers.set(key,{proxy,mode})
  }
  for (const task of tasks) {
    const pairedModes=new Set<TransportMode>()
    for (const read of task.proxyReads.values()) {
      if (!read.modes.size) add(read.proxy,null)
      for (const mode of read.modes) {add(read.proxy,mode);pairedModes.add(mode)}
    }
    for (const mode of task.modes) if (!pairedModes.has(mode)) add(null,mode)
  }
  const sorted=[...transfers.values()].sort((a,b)=>(a.proxy||'').localeCompare(b.proxy||'') || (a.mode||'').localeCompare(b.mode||''))
  return {rate,inspected:tasks.length,transfers:sorted}
}
const byId=<T extends {id:string}>(values:T[])=>[...new Map(values.map(value=>[value.id,value])).values()]
function measure(values:number[]):Measurement {
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b), n=sorted.length
  return {count:n,median:n ? (sorted[(n-1)>>1]+sorted[n>>1])/2 : null,p90:n ? sorted[Math.ceil(n*.9)-1] : null}
}
function transportSummary(tasks:ObservedTask[]):TransportSummary[] {
  return modes.map(mode=>{
    const observed=tasks.filter(t=>t.modes.has(mode))
    // When a workload used multiple transports we can count its observed modes,
    // but assigning its overall task speed to any one disk would be misleading.
    const diskRated=observed.filter(t=>t.modeRates.has(mode))
    const rated=diskRated.length ? diskRated : observed.filter(t=>t.modes.size===1 && t.rate!==null)
    return {mode,tasks:observed.length,runs:new Set(observed.map(t=>t.task.sessionId)).size,
      ratedRuns:new Set(rated.map(t=>t.task.sessionId)).size,rateBasis:diskRated.length ? 'disk' : 'task',
      rate:measure(diskRated.length ? diskRated.flatMap(t=>t.modeRates.get(mode)!) : rated.map(t=>t.rate!))}
  })
}
function busySummary(tasks:ObservedTask[]):BusySummary[] {
  return stages.map(stage=>({stage,busy:measure(tasks.flatMap(t=>t.busy?.[stage] ?? []))}))
}
function stageSummary(sessionStages:(BottleneckStage|null)[]):StageSummary[] {
  return stages.map(stage=>({stage,runs:sessionStages.filter(s=>s===stage).length}))
}
function isVmware(proxy:DeploymentProxy) {return /^(ViProxy|VMware(?:Proxy)?)$/i.test(proxy.type)}
function pool(proxies:DeploymentProxy[],complete:boolean) {
  let slots=0,known=0
  for (const proxy of proxies) {
    if (proxy.disabled===true || proxy.online===false) continue
    if (proxy.disabled!==false || proxy.online!==true || !Number.isInteger(proxy.maxTasks) || proxy.maxTasks!<0) {complete=false;continue}
    slots+=proxy.maxTasks!;known++
  }
  return {slots:known || complete ? slots : null,complete}
}
type DiskInventory={known:Map<string,number|null>;complete:boolean}
function nextWave(job:DeploymentJobInsight):Recommendation['capacity'] {
  const disks=job.diskCount, slots=job.eligibleSlots
  if (!job.diskCountComplete || !job.slotsComplete || !disks || !slots || disks<=slots) return undefined
  const fromWaves=Math.ceil(disks/slots)
  const requiredSlots=Math.ceil(disks/(fromWaves-1))
  return {disks,additionalSlots:requiredSlots-slots,fromWaves,toWaves:Math.ceil(disks/requiredSlots)}
}
function addVm(inventory:DiskInventory,key:string,disks?:number|null) {
  const n=Number.isSafeInteger(disks) && disks!>=0 ? disks! : null
  const prior=inventory.known.get(key)
  if (prior===undefined) inventory.known.set(key,n)
  else if (prior!==n) inventory.known.set(key,null)
}
function diskEvidence(inventory:DiskInventory) {
  const counts=[...inventory.known.values()], known=counts.filter(n=>n!==null)
  return {count:known.length || (inventory.complete && !counts.length) ? known.reduce((a,b)=>a+b,0) : null,
    complete:inventory.complete && known.length===counts.length}
}
function vmEvidence(job:DeploymentJob,estate:DiskInventory) {
  const inventory:DiskInventory={known:new Map(),complete:job.selectionComplete}
  for (const vm of job.explicitVMs) {
    const id=vm.id?.trim().toLowerCase()
    if (!id) {inventory.complete=false;estate.complete=false;continue}
    const key=JSON.stringify([job.platform?.toLowerCase(),vm.host?.trim().toLowerCase(),id])
    addVm(inventory,key,vm.diskCount)
    if (vm.host || /^[0-9a-f-]{36}$/i.test(id)) addVm(estate,key,vm.diskCount)
    else estate.complete=false
  }
  if (!inventory.complete) estate.complete=false
  return inventory
}
function observedProxyActivity(proxies:DeploymentProxy[],tasks:ObservedTask[]) {
  const timedDisks:TimedDisk[]=[]
  const samples=new Map(proxies.filter(isVmware).map(proxy=>[proxy.id,{
    id:proxy.id,name:proxy.name,slots:proxy.maxTasks,disks:0,tasks:new Set<string>(),intervals:[] as Interval[],
  }]))
  for (const observation of tasks) {
    for (const [disk,ids] of observation.diskProxies) {
      if (ids.size!==1) continue
      const proxyId=[...ids][0], sample=samples.get(proxyId)
      if (!sample) continue
      sample.disks++
      sample.tasks.add(observation.task.id)
      // Each entry describes one disk in one workload task. Repeated log
      // messages about the same disk never count as a second occupied slot.
      const ranges=mergedIntervals(observation.intervals.filter(s=>s.disk===disk).map(({start,end})=>({start,end})))
      if (ranges.length) {
        timedDisks.push({proxyId,taskId:observation.task.id,jobId:observation.task.jobId,ranges})
        sample.intervals.push(...ranges)
      }
    }
  }
  const proxyActivity=[...samples.values()].map(({id,name,tasks,disks,intervals,slots})=>({
    id,name,tasks:tasks.size,disks,peakObservedSlots:intervals.length ? peakConcurrency(intervals) : null,slots,
  }))
  return {proxyActivity,timedDisks}
}
/** Observed disk transfers intersecting a UTC window. Configuration remains current. */
export function proxyWindowActivity(model:DeploymentInsights,start:number,end:number,jobId?:string):WindowProxyActivity[] {
  const byProxy=new Map<string,{intervals:Interval[];tasks:Set<string>;disks:number}>()
  if (Number.isFinite(start) && Number.isFinite(end) && start<end) {
    for (const disk of model.timedDisks) {
      if (jobId && disk.jobId!==jobId) continue
      const overlap=disk.ranges.filter(r=>r.start<end && r.end>start)
      if (!overlap.length) continue
      const sample=byProxy.get(disk.proxyId) ?? {intervals:[],tasks:new Set<string>(),disks:0}
      sample.disks++
      sample.tasks.add(disk.taskId)
      for (const r of overlap) sample.intervals.push({start:Math.max(start,r.start),end:Math.min(end,r.end)})
      byProxy.set(disk.proxyId,sample)
    }
  }
  return model.proxyActivity.map(({id,name,slots})=>{
    const sample=byProxy.get(id)
    return {id,name,slots,peakObservedSlots:sample ? peakConcurrency(sample.intervals) : null,
      sampledDisks:sample?.disks ?? 0,sampledTasks:sample?.tasks.size ?? 0}
  })
}
function bucket<T,K extends string>(items:T[],key:(item:T)=>K) {
  const index=new Map<K,T[]>()
  for (const item of items) {
    const id=key(item), group=index.get(id)
    if (group) group.push(item)
    else index.set(id,[item])
  }
  return index
}
function combinedRate(jobs:DeploymentJobInsight[]) {
  const rateBasis=jobs.some(j=>j.rateBasis==='reported') ? 'reported' as const : 'effective' as const
  const rates=jobs.filter(j=>j.rateBasis===rateBasis).flatMap(j=>j.speedSeries.map(s=>s.bytesPerSecond))
  return {rateBasis,rate:measure(rates)}
}
const utc=(ms:number)=>new Date(ms).toISOString()
function finished(session:DeploymentSession,asOf:number) {
  const start=timestamp(session.startedAt), end=timestamp(session.endedAt)
  return start!==null && end!==null && start<end && end<=asOf ? {start,end} : null
}
function active(state:string|null) {return /^(starting|working|running|pending|stopping|postprocessing|waitingslot|waitingrepository)$/i.test(state || '')}
export function buildDeploymentInsights(evidence:DeploymentEvidence, historicalPaths?:ReadonlyMap<string,DeploymentPath>, visibleProxyIds?:ReadonlySet<string>):DeploymentInsights {
  const from=timestamp(evidence.from) ?? 0,to=timestamp(evidence.asOf) ?? from
  const sessions=byId(evidence.sessions).filter(s=>{
    const t=timestamp(s.startedAt)
    return t!==null && t>=from && t<=to
  }).sort((a,b)=>Date.parse(a.startedAt)-Date.parse(b.startedAt))
  const runById=new Map(sessions.map(s=>[s.id,s])), proxyByName=proxyNames(evidence.proxies)
  const plans=byId(evidence.jobs), pathById=new Map(plans.map(job=>[job.id,deploymentPath(job)]))
  const observations=byId(evidence.taskLogs).filter(t=>runById.get(t.sessionId)?.jobId===t.jobId)
    .map(t=>observeTask(t,proxyByName,pathById.get(t.jobId) ?? 'other'))
  const byRun=bucket(observations,t=>t.task.sessionId), tasksByJob=bucket(observations,t=>t.task.jobId)
  const sessionsByJob=bucket(sessions,s=>s.jobId), actual:ActualRun[]=[], planned:CalendarRun[]=[]
  const intervals=new Map<string,Interval[]>(), stageByRun=new Map<string,BottleneckStage|null>()
  const estate:DiskInventory={known:new Map(),complete:evidence.coverage.jobsComplete}
  const visibleProxies=visibleProxyIds ? evidence.proxies.filter(proxy=>visibleProxyIds.has(proxy.id)) : evidence.proxies
  const proxies=byId(visibleProxies).filter(isVmware)
  const capacity=pool(proxies,evidence.coverage.proxiesComplete && (!visibleProxyIds || proxies.length===visibleProxyIds.size))
  // Sessions can refer to a deleted job or an inaccessible definition. Keep the
  // actual history and identify its plan as unknown.
  for (const [id,known] of sessionsByJob) if (!pathById.has(id)) {
    pathById.set(id,historicalPaths?.get(id) ?? historicalPath(known))
    plans.push({id,name:known[0].name || id,type:'',platform:null,isDisabled:null,nextRun:null,schedule:null,explicitVMs:[],selectionComplete:false})
  }
  const schedules=new Map<string,number[]>()
  const jobs=plans.map(job=>{
    const path=pathById.get(job.id)!
    const runs=sessionsByJob.get(job.id) ?? [], tasks=tasksByJob.get(job.id) ?? []
    const vms=path==='vmware' || path==='hyperv' ? vmEvidence(job,estate) : null
    const disks=vms ? diskEvidence(vms) : {count:null,complete:false}
    const selected=job.proxyIds?.length ? proxies.filter(p=>job.proxyIds!.includes(p.id)) : proxies
    const selectable=path==='vmware' && job.proxyIds!=null
    const limits=pool(selected,evidence.coverage.proxiesComplete && (!job.proxyIds?.length || job.proxyIds.length===selected.length))
    const durations:number[]=[], ranges:Interval[]=[], reported:DeploymentJobInsight['speedSeries']=[], effective:DeploymentJobInsight['speedSeries']=[]
    for (const run of runs) {
      const end=finished(run,to), start=timestamp(run.startedAt)!
      if (end) {durations.push((end.end-end.start)/1000);ranges.push(end)}
      else if (start<to && active(run.state)) ranges.push({start,end:to})
      const rate=reportedRate(run.rate)
      if (rate!==null && end) reported.push({at:utc(start),bytesPerSecond:rate,sessionId:run.id})
      if (end && run.processedBytes!==null && Number.isFinite(run.processedBytes) && run.processedBytes>0) {
        effective.push({at:utc(start),bytesPerSecond:run.processedBytes/((end.end-end.start)/1000),sessionId:run.id})
      }
      const runTasks=byRun.get(run.id) ?? []
      const observedStages=new Set(runTasks.flatMap(t=>[...t.stages]))
      const stage=reportedStage(run.bottleneck) ?? (observedStages.size===1 ? [...observedStages][0] : null)
      stageByRun.set(run.id,stage)
      actual.push({jobId:job.id,jobName:job.name,sessionId:run.id,path,stage,stageLoad:sessionStageLoad(runTasks),start:utc(start),end:end ? utc(end.end) : null,result:run.result || run.state,
        ...(path==='vmware' && stage ? {performance:sessionPerformance(runTasks,rate)} : {})})
    }
    intervals.set(job.id,mergedIntervals(ranges))
    const duration=measure(durations), starts=scheduledStarts(job,from,to,evidence.scheduleTimeZone)
    if (starts) schedules.set(job.id,starts)
    for (const start of starts ?? []) planned.push({jobId:job.id,jobName:job.name,sessionId:null,start:utc(start),
      end:duration.median===null ? null : utc(start+duration.median*1000),result:null})
    const waits=tasks.filter(t=>t.proxyWait || t.infrastructureWait)
    const sortedWait=[...waits].sort((a,b)=>Number(b.proxyWait)-Number(a.proxyWait) || Date.parse(b.task.startedAt || '')-Date.parse(a.task.startedAt || ''))
    const speedSeries=reported.length ? reported : effective
    const insight:DeploymentJobInsight={id:job.id,name:job.name,type:job.type,platform:job.platform,path,
      scheduled:job.isDisabled===false && job.schedule?.runAutomatically===true,scheduleProjected:starts!==null,
      vmCount:vms?.known.size ?? 0,vmCountComplete:vms?.complete ?? false,diskCount:disks.count,diskCountComplete:disks.complete,
      eligibleSlots:selectable ? limits.slots : null,slotsComplete:selectable && limits.complete,
      runs:runs.length,durations:duration,rate:measure(speedSeries.map(s=>s.bytesPerSecond)),speedSeries,rateBasis:reported.length ? 'reported' : 'effective',
      sampledTasks:tasks.length,observedDisks:tasks.reduce((max,t)=>Math.max(max,t.disks.size),0),
      proxyWaitTasks:tasks.filter(t=>t.proxyWait).length,infrastructureWaitTasks:tasks.filter(t=>t.infrastructureWait).length,
      waitSessions:new Set(waits.map(t=>t.task.sessionId)).size,evidenceSessionId:sortedWait[0]?.task.sessionId ?? runs.at(-1)?.id ?? null,
      bottlenecks:stageSummary(runs.map(s=>stageByRun.get(s.id) ?? null)),stageBusy:busySummary(tasks),transports:transportSummary(tasks),
    }
    return insight
  }).sort((a,b)=>b.runs-a.runs || a.name.localeCompare(b.name))
  const recommendations:Recommendation[]=[]
  const planById=new Map(plans.map(job=>[job.id,job]))
  for (const job of jobs) {
    const plan=planById.get(job.id)!
    const startTimes=schedules.get(job.id)
    if (job.path==='vmware' && job.proxyWaitTasks && plan.proxyIds!=null && evidence.coverage.sessionsComplete &&
        plan.schedule?.daily?.isEnabled && startTimes?.length && job.durations.count>=2 && job.durations.median!==null) {
      const peers=plans.filter(other=>other.id!==job.id && pathById.get(other.id)==='vmware' && other.proxyIds!=null &&
        (!plan.proxyIds!.length || !other.proxyIds.length || other.proxyIds.some(id=>plan.proxyIds!.includes(id))))
      const other=peers.flatMap(p=>intervals.get(p.id) ?? [])
      const own=sessionsByJob.get(job.id) ?? []
      const repeated=startTimes.filter(start=>own.some(s=>Math.abs(Date.parse(s.startedAt)-start)<=30*MINUTE))
      // One displayed UTC minute must describe every occurrence (e.g. across DST).
      const sameWallClock=new Set(repeated.map(time=>Math.floor(time%DAY/MINUTE))).size===1
      const wall=plan.schedule.daily.localTime?.match(/^(\d{1,2}):(\d\d)/)
      const move=sameWallClock && wall && quieterStart(repeated,job.durations.median,other,from,to,+wall[1]*60 + +wall[2])
      if (move) recommendations.push({jobId:job.id,jobName:job.name,path:job.path,kind:'reschedule',sessionId:job.evidenceSessionId,...move})
    }
    const observedTasks=tasksByJob.get(job.id) || []
    const proxyRuns=new Set(observedTasks.filter(t=>t.proxyWait).map(t=>t.task.sessionId))
    const genericRuns=new Set(observedTasks.filter(t=>t.infrastructureWait).map(t=>t.task.sessionId))
    if (proxyRuns.size) recommendations.push({jobId:job.id,jobName:job.name,path:job.path,kind:'proxy',basis:'queue',sessionId:[...proxyRuns].at(-1)!,samples:proxyRuns.size,
      capacity:job.path==='vmware' && proxyRuns.size>=2 ? nextWave(job) : undefined})
    else if (genericRuns.size) recommendations.push({jobId:job.id,jobName:job.name,path:job.path,kind:'infrastructure',sessionId:[...genericRuns].at(-1)!,samples:genericRuns.size})
    const sorted=[...job.bottlenecks].sort((a,b)=>b.runs-a.runs), dominant=sorted[0]
    if (dominant.runs>=2 && dominant.runs>sorted[1].runs && !(dominant.stage==='Proxy' && proxyRuns.size)) {
      const run=(sessionsByJob.get(job.id) ?? []).filter(s=>stageByRun.get(s.id)===dominant.stage).at(-1)
      recommendations.push({jobId:job.id,jobName:job.name,path:job.path,kind:dominant.stage.toLowerCase() as 'source'|'proxy'|'network'|'target',basis:'bottleneck',sessionId:run?.id ?? null,samples:dominant.runs})
    }
  }
  recommendations.sort((a,b)=>Number(b.kind==='reschedule')-Number(a.kind==='reschedule') || b.samples-a.samples || a.jobName.localeCompare(b.jobName))
  const disks=diskEvidence(estate)
  const tasksByPath=bucket(observations,t=>pathById.get(t.task.jobId)!)
  const paths:DeploymentPathInsight[]=[]
  const jobsByPath=bucket(jobs,j=>j.path)
  for (const path of deploymentPaths) {
    const group=jobsByPath.get(path)
    if (!group) continue
    const tasks=tasksByPath.get(path) ?? []
    paths.push({path,jobs:group.length,runs:group.reduce((n,j)=>n+j.runs,0),sampledTasks:tasks.length,
      proxyWaitTasks:tasks.filter(t=>t.proxyWait).length,infrastructureWaitTasks:tasks.filter(t=>t.infrastructureWait).length,
      bottlenecks:stages.map((stage,index)=>({stage,runs:group.reduce((n,j)=>n+j.bottlenecks[index].runs,0)})),
      stageBusy:busySummary(tasks),...combinedRate(group)})
  }
  const vmwareTasks=tasksByPath.get('vmware') ?? []
  return {from:evidence.from,asOf:evidence.asOf,sourceName:evidence.sourceName,calendar:{
    scheduled:planned.sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)),actual:actual.sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)),anchoredTime:!evidence.scheduleTimeZone},
    jobs,paths,proxies:visibleProxies,coverage:evidence.coverage,warnings:evidence.warnings,
    totals:{jobs:byId(evidence.jobs).length,runs:sessions.length,vms:estate.known.size,vmCountComplete:estate.complete,
      disks:disks.count,diskCountComplete:disks.complete,onlineProxies:proxies.filter(p=>p.online===true && p.disabled===false).length,
      slots:capacity.slots,slotsComplete:capacity.complete,proxyWaitTasks:jobs.reduce((n,j)=>n+j.proxyWaitTasks,0),
      infrastructureWaitTasks:jobs.reduce((n,j)=>n+j.infrastructureWaitTasks,0),
      peakConcurrentJobs:peakConcurrency([...intervals.values()].flat()),...combinedRate(jobs)},
    ...observedProxyActivity(proxies,vmwareTasks),transports:transportSummary(vmwareTasks),
    bottlenecks:stageSummary([...stageByRun.values()]),stageBusy:busySummary(observations),recommendations}
}

type ScenarioOptions={extraSlots:number;transport:TransportMode;baselineTransport?:TransportMode;
  assumedBytesPerSecond?:number;assumedDisks?:number;assumedSlots?:number}
export function modelScenario(model:DeploymentInsights,jobId:string,options:ScenarioOptions):DeploymentScenario {
  const result:DeploymentScenario={slots:null,transport:null}
  const job=model.jobs.find(j=>j.id===jobId)
  if (!job || job.path!=='vmware') return result
  const disks=job.diskCountComplete ? job.diskCount : options.assumedDisks
  const slots=job.slotsComplete ? job.eligibleSlots : options.assumedSlots
  if (Number.isSafeInteger(slots) && slots!>0 && Number.isSafeInteger(disks) && disks!>0 &&
    Number.isSafeInteger(options.extraSlots) && options.extraSlots>=0 && Number.isSafeInteger(slots!+options.extraSlots)) {
    const proposed=slots!+options.extraSlots
    result.slots={current:slots!,proposed,disks:disks!,currentWaves:Math.ceil(disks!/slots!),proposedWaves:Math.ceil(disks!/proposed)}
  }
  const ranked=[...job.transports].filter(t=>t.rate.count>0).sort((a,b)=>b.rate.count-a.rate.count || b.tasks-a.tasks)
  const current=options.baselineTransport ? ranked.find(t=>t.mode===options.baselineTransport) : ranked[0]
  const target=job.transports.find(t=>t.mode===options.transport)
  if (!current || current.mode===options.transport || !current.rate.median || !target) return result
  const measured=target.ratedRuns>=2 && target.rateBasis===current.rateBasis ? target.rate.median : null
  const assumed=options.assumedBytesPerSecond
  const rate=assumed && Number.isFinite(assumed) && assumed>0 ? assumed : measured
  if (!rate) return result
  result.transport={current:current.mode,proposed:target.mode,currentRate:current.rate.median,proposedRate:rate,
    relativeTransferTime:current.rate.median/rate,source:rate===assumed ? 'assumed' : 'observed'}
  return result
}
