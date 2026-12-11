// Open Backup UI v1.5.0
import {activityBuckets,capacitySummary,isRunning,needsAttention,repositoryRisk,sessionSummary,utilization,type OperationsSnapshot} from '../operations/model'
import {inspectionCell,inspectionDayComplete,type InspectionPage} from '../protection-inspection/model'
import type {DeploymentInsights,StageSummary} from '../deployment-insights/model'

export type InspectionLensPreview = {
  mode: InspectionPage['mode']
  asOf: string
  total: number
  dates: string[]
  rows: {name: string; cells: ReturnType<typeof inspectionCell>['state'][]}[]
  partial: boolean
}

export type DeploymentLensPreview = {
  asOf: string
  from: string
  jobs: number
  runs: number
  stages: StageSummary[]
  partial: boolean
}

export type LensPreviewGallery = {
  health?: {asOf: string; range: OperationsSnapshot['range']; data: NonNullable<ReturnType<typeof lensPreviews>>}
  protection?: InspectionLensPreview
  jobs?: InspectionLensPreview
  deployment?: DeploymentLensPreview
}

export function inspectionLensPreview(page: InspectionPage): InspectionLensPreview {
  const dates = page.dates.slice(-7)
  const rows = page.rows.slice(0, 3).map(row => {
    const eventsByDate = new Map(dates.map(date => [date, [] as typeof row.events]))
    for (const event of row.events) eventsByDate.get(event.at.slice(0, 10))?.push(event)
    const cells = dates.map(date => inspectionCell(eventsByDate.get(date)!, inspectionDayComplete(row, date)).state)
    return {name: row.name, cells}
  })
  return {mode: page.mode, asOf: page.asOf, total: page.total, dates, rows,
    partial: !page.inventoryComplete || page.warnings.length > 0 || page.rows.some(row => !row.complete)}
}

export function deploymentLensPreview(model: DeploymentInsights): DeploymentLensPreview {
  return {asOf: model.asOf, from: model.from, jobs: model.totals.jobs, runs: model.totals.runs,
    stages: model.bottlenecks, partial: !model.coverage.jobsComplete || !model.coverage.sessionsComplete ||
      model.coverage.hasMore || model.coverage.failedReads > 0 || model.coverage.limited}
}

export function lensPreviews(snapshot:OperationsSnapshot|null) {
  if(!snapshot)return null
  const sessions=snapshot.sessions.available?sessionSummary(snapshot):null
  const buckets=sessions?activityBuckets(snapshot):[]
  // Fold the entire selected window into twelve bars; no sessions are dropped.
  const activity=Array.from({length:Math.min(12,buckets.length)},()=>({Success:0,Warning:0,Failed:0}))
  buckets.forEach((bucket,index)=>{const target=activity[Math.floor(index*activity.length/buckets.length)];for(const status of ['Success','Warning','Failed'] as const)target[status]+=bucket[status]})
  const jobs=snapshot.jobs.available?snapshot.jobs.data:null
  const repositories=snapshot.repositories.available?snapshot.repositories.data:null
  const attention=jobs?.filter(needsAttention)
  const risks=['Offline','Critical','Low space','Outdated']
  const ranked=repositories?[...repositories].sort((a,b)=>{
    const rank=(r:typeof a)=>[...risks,'Unknown','Healthy'].indexOf(repositoryRisk(r))
    return rank(a)-rank(b)||(utilization(b)??-1)-(utilization(a)??-1)||a.name.localeCompare(b.name)
  }):[]
  return {
    overview:{summary:sessions ? {completed:sessions.completed,success:sessions.success,warning:sessions.warning,failed:sessions.failed,percent:sessions.percent} : null,activity,partial:!snapshot.sessions.complete},
    operations:{attention:attention?.length??null,failed:attention?.filter(j=>j.lastResult==='Failed').length??null,warning:attention?.filter(j=>j.lastResult==='Warning').length??null,active:jobs?.filter(isRunning).length??null,partial:!snapshot.jobs.complete},
    capacity:{atRisk:repositories?.filter(r=>risks.includes(repositoryRisk(r))).length??null,total:repositories?.length??null,summary:repositories?capacitySummary(repositories):null,rows:ranked.slice(0,3).map(r=>({id:r.id,name:r.name,used:utilization(r),risk:repositoryRisk(r)})),partial:!snapshot.repositories.complete},
  }
}
