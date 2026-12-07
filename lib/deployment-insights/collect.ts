// Open Backup UI v1.4.0
import { z } from 'zod'
import { investigationSessionSchema, logSchema, taskSchema, validId } from '../investigation/model'
import { readOperationsCollection } from '../operations/load'
import { isProtectionSession, jobSchema } from '../operations/model'
import { proxyConfigSchema, proxyStateSchema } from '../proxies/model'
import { isAbortedRead, isAuthorizationError } from '../recovery/catalog-cache'
import type { DeploymentJob, DeploymentProxy, DeploymentSession, DeploymentTaskLog } from './evidence-types'
import { deploymentPath } from './workload-path'
import { reportedStage } from './task-observations'

export type Read = (path:string)=>Promise<unknown>
const text=z.string().nullish(), flag=z.boolean().nullish(), number=z.number().finite().nullish()
const selection=z.object({type:text,platform:text,name:text,objectId:text,hostName:text})
const windowDays=z.object({days:z.array(z.object({day:text,hours:text})).nullish()}).nullish()
const schedule=z.object({
  runAutomatically:flag,
  daily:z.object({isEnabled:flag,dailyKind:text,days:z.array(z.string()).nullish(),localTime:text}).nullish(),
  monthly:z.object({isEnabled:flag,dayOfWeek:text,dayNumberInMonth:text,dayOfMonth:number,months:z.array(z.string()).nullish(),localTime:text}).nullish(),
  periodically:z.object({isEnabled:flag,periodicallyKind:text,frequency:number,startTimeWithinAnHour:number,backupWindow:windowDays}).nullish(),
  afterThisJob:z.object({isEnabled:flag,jobName:text}).nullish(),backupWindow:z.object({isEnabled:flag}).nullish(),
}).nullish()
const definition=z.object({id:z.string(),name:text,type:text,isDisabled:flag,schedule,
  virtualMachines:z.object({includes:z.array(selection).nullish(),excludes:z.object({vms:z.array(selection).nullish()}).nullish()}).nullish(),
  storage:z.object({backupProxies:z.object({autoSelectEnabled:flag,proxyIds:z.array(z.string()).nullish()}).nullish()}).nullish(),
})
const lower=(value:string)=>value.toLowerCase()
export function timeValue(value:string|null|undefined) {
  if (!value || !/(?:z|[+-]\d\d:\d\d)$/i.test(value)) return null
  const millis=Date.parse(value)
  return Number.isFinite(millis) && millis>0 ? value : null
}
function byteSize(value:number|null|undefined) {return value!=null && value>=0 ? value : null}
const keyOf=(item:z.infer<typeof selection>)=>JSON.stringify([item.platform?.toLowerCase(),item.hostName?.toLowerCase(),item.objectId?.toLowerCase()])
function isVM(item:z.infer<typeof selection>) {return item.type?.toLowerCase()==='virtualmachine' && !!item.objectId && !!item.hostName}
function makeJob(id:string,def:z.infer<typeof definition>|undefined,state:z.infer<typeof jobSchema>|undefined):DeploymentJob {
  const includes=def?.virtualMachines?.includes, excludes=def?.virtualMachines?.excludes?.vms || []
  const veto=new Set(excludes.filter(isVM).map(keyOf))
  // A container exclusion may include any directly named VM. Its membership
  // cannot be inferred from a name or the job's unexpanded object count.
  const direct=new Map((excludes.every(isVM) ? includes||[] : []).filter(item=>isVM(item) && !veto.has(keyOf(item))).map(item=>[keyOf(item),item]))
  const type=def?.type || state?.type || 'Unknown', proxy=def?.storage?.backupProxies
  const path=deploymentPath({type})
  return {id,name:def?.name || state?.name || id,type,
    platform:path==='vmware' ? 'VMware' : path==='hyperv' ? 'Hyper-V' : null,
    isDisabled:def?.isDisabled ?? (state?.status==='Disabled' ? true : null),nextRun:timeValue(state?.nextRun),schedule:def?.schedule ?? null,
    explicitVMs:[...direct.values()].map(item=>({id:item.objectId!,name:item.name||item.objectId!,host:item.hostName!})),
    selectionComplete:!!includes && includes.every(isVM) && excludes.every(isVM),
    proxyIds:proxy?.autoSelectEnabled===true ? [] : proxy?.autoSelectEnabled===false && proxy.proxyIds?.length && proxy.proxyIds.every(validId) ? proxy.proxyIds.map(lower) : null}
}
async function collection<T extends {id:string}>(read:Read,path:string,schema:z.ZodType<T>,max:number) {
  try {return await readOperationsCollection(read,path,schema,max,item=>item.id.toLowerCase(),true)}
  catch(error) {
    if ((isAuthorizationError(error) && error instanceof Error && 'status' in error && error.status===401) || isAbortedRead(error)) throw error
    return {data:[] as T[],available:false,complete:false}
  }
}
export async function loadConfiguration(read:Read) {
  const zone=async()=>{
    try {
      const info=z.object({ianaTimeZoneId:z.string().min(1)}).parse(await read('/api/v1/serverTime'))
      return Intl.DateTimeFormat('en',{timeZone:info.ianaTimeZoneId}).resolvedOptions().timeZone
    } catch(error) {
      if ((isAuthorizationError(error) && error instanceof Error && 'status' in error && error.status===401) || isAbortedRead(error)) throw error
      return null
    }
  }
  const [defs,states,configs,statuses,scheduleTimeZone]=await Promise.all([
    collection(read,'/api/v1/jobs',definition,1500),collection(read,'/api/v1/jobs/states',jobSchema,1500),
    collection(read,'/api/v1/backupInfrastructure/proxies',proxyConfigSchema,1000),collection(read,'/api/v1/backupInfrastructure/proxies/states',proxyStateSchema,1000),
    zone(),
  ])
  const defMap=new Map(defs.data.filter(row=>validId(row.id)).map(row=>[lower(row.id),row]))
  const stateMap=new Map(states.data.filter(row=>validId(row.id)).map(row=>[lower(row.id),row]))
  const jobs=[...new Set([...defMap.keys(),...stateMap.keys()])].map(id=>makeJob(id,defMap.get(id),stateMap.get(id)))
  const configsById=new Map(configs.data.map(row=>[row.id,row])),statesById=new Map(statuses.data.map(row=>[row.id,row]))
  const proxies:DeploymentProxy[]=[...new Set([...configsById.keys(),...statesById.keys()])].map(id=>{
    const config=configsById.get(id),state=statesById.get(id),slots=config?.server?.maxTaskCount
    const hostConflict=!!(state?.hostId && config?.server?.hostId && state.hostId!==config.server.hostId)
    return {id,name:config?.name||state?.name||id,hostName:hostConflict ? null : (config?.server?.hostName || state?.hostName || null),type:config?.type||state?.type||'Unknown',
      online:state?.isOnline??null,disabled:state?.isDisabled??null,
      maxTasks:slots!=null && Number.isSafeInteger(slots) && slots>=0 ? slots : null,configuredTransport:config?.server?.transportMode??null}
  })
  return {jobs,proxies,scheduleTimeZone,jobsComplete:defs.complete && states.complete,proxiesComplete:configs.complete && statuses.complete,
    available:defs.available || states.available || configs.available || statuses.available}
}

const meta=z.object({skip:number,limit:number,count:number,total:number}).optional()
const historyPage=z.object({data:z.array(investigationSessionSchema),pagination:meta})
const taskPage=z.object({data:z.array(taskSchema),pagination:meta})
const LOG_CAP=32
export const SESSION_PAGE=500
export const HISTORY_LIMIT=20000
export const TASKS_PER_SESSION=3
export const SESSION_SAMPLE=36
const PROXY_SESSION_SAMPLE=12
const PROXY_TASKS_PER_SESSION=12
export async function readHistoryPage(read:Read,from:string,asOf:string,offset:number) {
  const query=new URLSearchParams({createdAfterFilter:from,createdBeforeFilter:new Date(Date.parse(asOf)+1).toISOString(),
    orderColumn:'CreationTime',orderAsc:'false',skip:String(offset),limit:String(SESSION_PAGE)})
  const {data,pagination}=historyPage.parse(await read('/api/v1/sessions?'+query))
  const ids=data.map(row=>row.id)
  if (data.length>SESSION_PAGE || (pagination?.skip!=null && pagination.skip!==offset) ||
      (pagination?.count!=null && pagination.count!==data.length) || new Set(ids).size!==ids.length)
    throw new Error('Inconsistent VBR session page')
  const sessions:DeploymentSession[]=[]
  for (const row of data) {
    const start=timeValue(row.creationTime)
    if (!isProtectionSession(row) || !validId(row.id) || !validId(row.jobId) || !start ||
        Date.parse(start)<Date.parse(from) || Date.parse(start)>Date.parse(asOf)) continue
    sessions.push({id:row.id,jobId:row.jobId,name:row.name||row.id,sessionType:row.sessionType??null,startedAt:start,endedAt:timeValue(row.endTime),
      state:row.state??null,result:row.result?.result??null,rate:row.progress?.processingRate??null,bottleneck:row.progress?.bottleneck??null,
      processedBytes:byteSize(row.progress?.processedSize),readBytes:byteSize(row.progress?.readSize),transferredBytes:byteSize(row.progress?.transferredSize)})
  }
  const next=offset+data.length
  const done=pagination?.total!=null ? next>=pagination.total : data.length<(pagination?.limit || SESSION_PAGE)
  if (!data.length && !done) throw new Error('Empty intermediate VBR session page')
  return {sessions,ids,next,done,total:pagination?.total??null}
}
export function sampleSessions(sessions:DeploymentSession[],jobs:DeploymentJob[]) {
  const supported=new Set(jobs.filter(job=>deploymentPath(job)!=='other').map(job=>job.id))
  const vmware=new Set(jobs.filter(job=>deploymentPath(job)==='vmware').map(job=>job.id))
  const proxyRuns:DeploymentSession[]=[]
  const buckets=new Map<string,Map<string,DeploymentSession>>()
  let eligible=0
  for (const run of [...sessions].sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt) || a.id.localeCompare(b.id))) {
    if (!supported.has(run.jobId) || !run.endedAt || Date.parse(run.endedAt)<Date.parse(run.startedAt)) continue
    eligible++
    if (proxyRuns.length<PROXY_SESSION_SAMPLE && vmware.has(run.jobId) && reportedStage(run.bottleneck)==='Proxy') proxyRuns.push(run)
    const days=buckets.get(run.jobId) ?? new Map<string,DeploymentSession>()
    const day=new Date(run.startedAt).toISOString().slice(0,10)
    if (!days.has(day)) days.set(day,run)
    buckets.set(run.jobId,days)
  }
  // One run per job/day. Rotate across jobs before taking a second day from any job.
  const byJob=[...buckets.values()].map(byDay=>[...byDay.values()])
  const selected:DeploymentSession[]=[]
  for (let day=0;day<8 && selected.length<SESSION_SAMPLE;day++) {
    for (const job of byJob) if (job[day] && selected.length<SESSION_SAMPLE) selected.push(job[day])
  }
  // Keep the balanced sample as well as recent proxy-limited runs missed by its job/day rotation.
  const priority=new Set(proxyRuns.map(run=>run.id))
  return {selected:[...proxyRuns,...selected.filter(run=>!priority.has(run.id))],eligible,priority}
}
export async function readSampleTasks(read:Read,run:DeploymentSession,includeProxyEvidence=false) {
  const limit=includeProxyEvidence ? PROXY_TASKS_PER_SESSION : TASKS_PER_SESSION
  const {data,pagination}=taskPage.parse(await read('/api/v1/sessions/'+encodeURIComponent(run.id)+'/taskSessions?skip=0&limit='+limit))
  if (pagination?.skip || (pagination?.count!=null && pagination.count!==data.length)) throw new Error('Inconsistent VBR task page')
  const matching=data.filter(row=>row.sessionId===run.id && validId(row.id))
  const selected=matching.slice(0,limit)
  const total=pagination?.total ?? data.length
  return {tasks:selected,total:Math.max(total,matching.length),limited:matching.length!==data.length || total!==selected.length ||
    (pagination?.total==null && data.length>=limit)}
}
// Only timing, resource, disk and throughput messages are relevant to deployment analysis.
// Other task diagnostics and nested additionalInfo may contain application-specific data.
const relevant=/\b(?:waiting|busy|resources?|proxy|proxies|hard disk|virtual disk|disk \d+|read at|hotadd|hot.add|nbd(?:ssl)?|san|bottleneck|load)\b/i
export async function readWorkloadLog(read:Read,run:DeploymentSession,task:z.infer<typeof taskSchema>):Promise<DeploymentTaskLog> {
  const response=z.object({records:z.array(logSchema),totalRecords:number}).parse(await read('/api/v1/taskSessions/'+encodeURIComponent(task.id)+'/logs'))
  const matching=response.records.filter(line=>relevant.test((line.title||'')+' '+(line.description||'')))
  return {id:task.id,sessionId:run.id,jobId:run.jobId,name:task.name||task.id,startedAt:timeValue(task.creationTime),endedAt:timeValue(task.endTime),
    rate:task.progress?.processingRate??null,bottleneck:task.progress?.bottleneck??null,
    records:matching.slice(0,LOG_CAP).map(line=>({title:(line.title||'').slice(0,512),description:(line.description||'').slice(0,512),
      startTime:timeValue(line.startTime),updateTime:timeValue(line.updateTime),status:line.status??null})),
    complete:(response.totalRecords==null || response.totalRecords===response.records.length) && matching.length<=LOG_CAP}
}

export function diskCount(response:unknown) {
  const {disks}=z.object({platform:z.literal('VSphere'),disks:z.array(z.object({id:z.number().int()}))}).parse(response)
  if (new Set(disks.map(disk=>disk.id)).size!==disks.length) throw new Error('Ambiguous virtual disk identifiers')
  return disks.length
}
