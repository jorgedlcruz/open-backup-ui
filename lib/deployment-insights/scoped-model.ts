// Open Backup UI v1.4.0
import type { DeploymentEvidence, DeploymentSession } from './evidence-types'
import { buildDeploymentInsights, type DeploymentInsights } from './model'
import { DAY } from './schedule'
import type { DeploymentScope } from './scope'
import { deploymentPath, historicalPath, type DeploymentPath } from './workload-path'

type SelectionJob={id:string;name:string;path:DeploymentPath}
export type ScopedDeploymentInsights=DeploymentInsights & {selectionJobs:SelectionJob[]}

export function deploymentCatalog(evidence:DeploymentEvidence):SelectionJob[] {
  const jobs=new Map(evidence.jobs.map(job=>[job.id,{id:job.id,name:job.name,path:deploymentPath(job)}]))
  const historical=new Map<string,DeploymentSession[]>()
  for (const run of evidence.sessions) {
    if (jobs.has(run.jobId)) continue
    const group=historical.get(run.jobId)
    if (group) group.push(run)
    else historical.set(run.jobId,[run])
  }
  for (const [id,runs] of historical) jobs.set(id,{id,name:runs[0].name || id,path:historicalPath(runs)})
  return [...jobs.values()].sort((a,b)=>a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

// Keep an all-jobs projection for the requested time range. A focused job's
// proposed schedule still needs to account for other jobs competing for the same proxies.
export function deploymentWindow(evidence:DeploymentEvidence, days:DeploymentScope['days'], selectionJobs:SelectionJob[]) {
  const end=Date.parse(evidence.asOf), start=Math.max(Date.parse(evidence.from),end-days*DAY)
  const sessions=evidence.sessions.filter(run=>{const at=Date.parse(run.startedAt);return at>=start && at<=end})
  const sessionIds=new Set(sessions.map(run=>run.id))
  const window={...evidence,from:new Date(start).toISOString(),sessions,taskLogs:evidence.taskLogs.filter(task=>sessionIds.has(task.sessionId)),
    coverage:{...evidence.coverage},warnings:[...evidence.warnings]}
  const paths=new Map(selectionJobs.map(job=>[job.id,job.path]))
  const model:ScopedDeploymentInsights={...buildDeploymentInsights(window,paths),selectionJobs}
  return {window,paths,model}
}

export function scopedDeploymentModel({window,paths,model}:ReturnType<typeof deploymentWindow>, scope:DeploymentScope):ScopedDeploymentInsights {
  if (!scope.workload && !scope.job) return model
  const selected=model.selectionJobs.filter(job=>(!scope.workload || job.path===scope.workload) && (!scope.job || job.id===scope.job))
  const ids=new Set(selected.map(job=>job.id))
  const jobs=window.jobs.filter(job=>ids.has(job.id))
  const filtered={...window,jobs,sessions:window.sessions.filter(run=>ids.has(run.jobId)),taskLogs:window.taskLogs.filter(task=>ids.has(task.jobId))}
  const vmware=selected.filter(job=>job.path==='vmware')
  const vmPlans=jobs.filter(job=>paths.get(job.id)==='vmware')
  // Automatic proxy selection, a missing job, or an unavailable assignment
  // means the configured pool cannot be narrowed to specific proxy IDs.
  const explicitPool=vmPlans.length===vmware.length && vmPlans.every(job=>job.proxyIds?.length)
  const proxies=explicitPool ? new Set(vmPlans.flatMap(job=>job.proxyIds!)) : undefined
  return {...buildDeploymentInsights(filtered,paths,proxies),selectionJobs:model.selectionJobs,
    recommendations:model.recommendations.filter(rec=>ids.has(rec.jobId))}
}
