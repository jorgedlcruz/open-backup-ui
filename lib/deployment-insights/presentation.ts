// Open Backup UI v1.5.0
import { createHash } from 'node:crypto'
import type { DeploymentEvidence } from './evidence-types'
import { defaultDeploymentScope, deploymentScopeQuery, type DeploymentScope } from './scope'
import { deploymentCatalog, deploymentWindow, scopedDeploymentModel, type ScopedDeploymentInsights } from './scoped-model'

export type DeploymentViewReply = {
  version:string; sourceKey:string; pending:boolean; model?:ScopedDeploymentInsights
}

// Job arrays belong to a single authenticated cache entry. Evicting that
// entry also releases its computed view, including the underlying session IDs.
type ProjectionCache = {
  version:string; catalog:ReturnType<typeof deploymentCatalog>
  windows:Map<DeploymentScope['days'],ReturnType<typeof deploymentWindow>>
  filtered:Map<string,ScopedDeploymentInsights>
}
const projections = new WeakMap<DeploymentEvidence['jobs'],ProjectionCache>()

export function deploymentView(evidence:DeploymentEvidence, sourceKey:string, previous:string|null, scope:DeploymentScope=defaultDeploymentScope):DeploymentViewReply {
  const snapshot=evidence.snapshotVersion
  if (!snapshot) throw new Error('Missing deployment snapshot version.')
  const key=deploymentScopeQuery(scope)
  const version=key ? snapshot+'.'+createHash('sha256').update(key).digest('base64url') : snapshot
  const reply={version,sourceKey,pending:evidence.coverage.hasMore}
  if (previous===version) return reply
  let saved=projections.get(evidence.jobs)
  if (!saved || saved.version!==snapshot) {
    saved={version:snapshot,catalog:deploymentCatalog(evidence),windows:new Map(),filtered:new Map()}
    projections.set(evidence.jobs,saved)
  }
  let window=saved.windows.get(scope.days)
  if (!window) {
    window=deploymentWindow(evidence,scope.days,saved.catalog)
    saved.windows.set(scope.days,window)
  }
  if (!scope.job && !scope.workload) return {...reply,model:window.model}
  const existing=saved.filtered.get(key)
  const model=existing ?? scopedDeploymentModel(window,scope)
  saved.filtered.delete(key)
  saved.filtered.set(key,model)
  if (saved.filtered.size>16) saved.filtered.delete(saved.filtered.keys().next().value!)
  return {...reply,model}
}
