// Open Backup UI v1.5.0
import type { ActualRun, BottleneckStage, DeploymentPath } from './model'

export const deploymentLensUrl = '/vbr/lens/deployment'
export const bottlenecksUrl = deploymentLensUrl + '/bottlenecks'
type LensScope = { workload?:string|null; job?:string|null; days?:string|null; source?:string|null }
export function deploymentHref(scope:LensScope & { stage?:BottleneckStage }) {
  const params = new URLSearchParams()
  for (const [key,value] of Object.entries(scope)) if (value) params.set(key,value)
  const path = scope.stage ? bottlenecksUrl : deploymentLensUrl
  return params.size ? path + '?' + params : path
}

export function deploymentParentHref(query:Pick<URLSearchParams,'get'>) {
  return deploymentHref({workload:query.get('workload'),job:query.get('job'),days:query.get('days'),source:query.get('source')})
}

export type BottleneckJob = { id:string; name:string; path:DeploymentPath; runs:ActualRun[] }
export function bottleneckJobs(runs:readonly ActualRun[], filters:{workload:string; job:string; stage:string; status:string; query:string}) {
  const groups = new Map<string,BottleneckJob>(), term = filters.query.trim().toLocaleLowerCase()
  for (const run of runs) {
    if (!run.stage || (filters.stage && run.stage !== filters.stage) ||
        (filters.workload && run.path !== filters.workload) || (filters.job && run.jobId !== filters.job) ||
        (filters.status && (run.result || 'Not reported') !== filters.status)) continue
    if (term && ![run.jobName,run.jobId,run.sessionId,...(run.performance?.transfers ?? []).map(t=>[t.proxy,t.mode].join(' '))]
      .some(value=>value.toLocaleLowerCase().includes(term))) continue
    let group = groups.get(run.jobId)
    if (!group) {
      group = {id:run.jobId,name:run.jobName,path:run.path,runs:[]}
      groups.set(group.id,group)
    }
    group.runs.push(run)
  }
  const jobs = [...groups.values()]
  for (const job of jobs) job.runs.sort((a,b)=>b.start.localeCompare(a.start) || a.sessionId.localeCompare(b.sessionId))
  return jobs.sort((a,b)=>b.runs.length-a.runs.length || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}
