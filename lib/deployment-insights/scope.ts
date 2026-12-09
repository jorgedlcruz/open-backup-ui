// Open Backup UI v1.5.0
import { deploymentPaths, type DeploymentPath } from './workload-path'

export type DeploymentScope = { workload:DeploymentPath|null; job:string|null; days:1|3|7 }
export const defaultDeploymentScope:DeploymentScope = {workload:null,job:null,days:7}

export function deploymentScope(query:Pick<URLSearchParams,'get'>):DeploymentScope {
  const value=query.get('workload'), days=query.get('days'), job=query.get('job')?.trim()
  return {
    workload:deploymentPaths.find(path=>path===value) ?? null,
    job:job || null,
    days:days==='1' ? 1 : days==='3' ? 3 : 7,
  }
}

export function deploymentScopeQuery({workload,job,days}:DeploymentScope) {
  const query=new URLSearchParams()
  if (days!==7) query.set('days',String(days))
  if (workload) query.set('workload',workload)
  if (job) query.set('job',job)
  return query.toString()
}
