// Open Backup UI v1.6.0
import { azureStatus, instant, number, optionalReadFailure, readAzurePages, record, rows, text } from './collect'
import type { AzureRead, AzureStatus } from './model'

export type JobAttempt = {
  id: string; status: AzureStatus; at?: string; end?: string; result: string
  total?: number; read?: number; processed?: number; transferred?: number; rate?: number
}
export type JobWorkload = {
  id: string; resourceId: string; name: string; region: string; type: string; subscription: string
  group: string; status: AzureStatus; attempts: JobAttempt[]
}
export type JobLogEntry = {at?:string; status:AzureStatus; message:string; duration:string; resourceId:string}
export type JobRun = {
  id:string; name:string; at?:string; end?:string; type:string; result:string; status:AzureStatus; expected?:number
  workloads:JobWorkload[]; log:JobLogEntry[]; warnings:string[]; regions:string[]; complete:boolean
}
export const isAzureId = (value:string) => /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(value)

// Validate policy ownership even for deep links to runs outside the history window.
export async function collectJobRun(read:AzureRead, policyId:string, sessionId:string):Promise<JobRun | null> {
  if (!isAzureId(sessionId) || !isAzureId(policyId)) return null
  const path = '/jobSessions/' + sessionId
  const data = record(await read('/api/v10' + path))
  const info = record(data.backupJobInfo)
  if (text(data.id).toLowerCase() !== sessionId.toLowerCase() ||
    text(info.policyId).toLowerCase() !== policyId.toLowerCase()) return null
  const [items, response] = await Promise.all([
    readAzurePages(read,path+'/protectedItems'),
    read('/api/v10'+path+'/log').then(record).catch(optionalReadFailure),
  ])
  const expected = number(info.protectedInstancesCount)
  const warnings:string[] = []
  let complete = items.complete && (expected === undefined || items.items.length >= expected)
  const workloads = items.items.map((item,i):JobWorkload=>{
    const resource = record(item.resource)
    const resourceId = text(resource.id)
    const attempts = rows(item.runs).flatMap((run,j) => {
      const owner = text(run.jobSessionId)
      if (owner && owner.toLowerCase()!==sessionId.toLowerCase()) {
        complete = false
        return []
      }
      const rates = record(run.rates)
      const at = instant(run.startTime)
      return [{
        id:[sessionId,at,j].join(':'), at, end:instant(run.endTime), status:azureStatus(run.status), result:text(run.status),
        total:number(rates.totalDataBytes), read:number(rates.readDataBytes), processed:number(rates.processedDataBytes),
        transferred:number(rates.transferredDataBytes), rate:number(rates.processingRateBytesPerSecond),
      }]
    }).sort((a,b)=>(b.at??'').localeCompare(a.at??''))
    if (!attempts.length || !resourceId) complete=false
    return {
      id:resourceId || 'unidentified-'+i, resourceId, attempts, name:text(resource.displayName)||text(resource.name)||'Unnamed resource',
      region:text(resource.regionName)||text(resource.regionId), type:text(resource.resourceType),
      subscription:text(resource.subscriptionName), group:text(resource.resourceGroupName),
      status:attempts[0]?.status??'other',
    }
  })
  if (!complete) warnings.push('Workload evidence is incomplete. Results cover the tasks returned by the appliance.')
  const matched = response && (!response.jobSessionId || text(response.jobSessionId).toLowerCase()===sessionId.toLowerCase()) && Array.isArray(response.log)
  if (!matched) warnings.push('The appliance did not return the session log.')
  const log = rows(matched ? response.log : []).map(entry=>({
    at:instant(entry.logTime)??instant(entry.executionStartTime), status:azureStatus(entry.status),
    resourceId:text(entry.resourceHashId), message:text(entry.message), duration:text(entry.executionDuration),
  }))
  return {
    id:sessionId, name:text(info.policyName), at:instant(data.executionStartTime), end:instant(data.executionStopTime),
    type:text(data.localizedType)||text(data.type), status:azureStatus(data.status), result:text(data.status),
    regions:Array.isArray(data.regions)?data.regions.map(text).filter(Boolean):[], expected, complete, workloads, log, warnings,
  }
}

export function workloadLog(log:JobLogEntry[], workload:JobWorkload) {
  if (!workload.resourceId) return []
  return log.filter(entry=>entry.resourceId.toLowerCase()===workload.resourceId.toLowerCase())
}

export function runBytes(run:JobRun, field:'processed'|'read'|'transferred') {
  const attempts = run.workloads.flatMap(item=>item.attempts)
  if (!run.complete || !attempts.length || attempts.some(item=>item[field]==null)) return
  return attempts.reduce((sum,item)=>sum+(item[field]??0),0)
}
