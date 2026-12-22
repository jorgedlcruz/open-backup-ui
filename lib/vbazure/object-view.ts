// Open Backup UI v1.6.0
import type { AzureObjectDetail, AzureRestorePoint } from './object-points'
import type { AzureProtection } from './model'
import { restoreActions } from './restore-actions'

/** Use the complete, deduplicated detail feed, independent of explorer filters. */
export function retainedPointSummary({object,points}:AzureObjectDetail) {
  const byKind: Record<AzureProtection,number> = {Snapshot:0,Backup:0,Archive:0,Continuous:0,Other:0}
  let retained = 0, knownFiles = 0, size = 0
  let latest:AzureRestorePoint | undefined, oldest:AzureRestorePoint | undefined
  for (const point of points) {
    if (point.corrupted) continue
    latest ??= point
    oldest = point
    retained++
    byKind[point.kind]++
    // Archive is a repository file tier. Snapshot sizes and repeated chain
    // totals would overstate the amount stored in retained backup files.
    if (point.kind !== 'Backup' && point.kind !== 'Archive') continue
    if (point.sizeBytes == null) continue
    size += point.sizeBytes
    knownFiles++
  }
  const files = byKind.Backup + byKind.Archive
  const complete = object.pointsComplete && knownFiles === files
  return {retained,byKind,latest,oldest,files,knownFiles,complete,backupBytes:complete || knownFiles ? size : undefined}
}

export function actionLabel(point:AzureRestorePoint) {
  if (point.corrupted) return 'Corrupted'
  if (point.retrieval === 'Retrieving') return 'Retrieving'
  const actions = restoreActions(point)
  return actions.includes('retrieve') ? 'Retrieve' : actions.length ? 'Restore' : 'Unavailable'
}

export function policyHref(objectId:string,policyId:string,sessionId?:string) {
  const params = new URLSearchParams()
  if (sessionId) params.set('session',sessionId)
  params.set('object',objectId)
  return '/vbazure/jobs/' + encodeURIComponent(policyId) + '?' + params
}

export function restoreHref(objectId:string,pointId:string) {
  return '/vbazure/restore?' + new URLSearchParams({object:objectId,point:pointId})
}

export function pointStatus(point:AzureRestorePoint) {
  if (point.corrupted) return 'Corrupted'
  if (point.retrieval === 'Retrieving') return 'Retrieving'
  if (point.retrieval === 'Retrieved') return 'Retrieved'
  return 'Retained'
}

export const pointFacets = [
  {key:'kind', title:'Protection type', values:(p:AzureRestorePoint)=>[p.kind]},
  {key:'gfs', title:'Retention', values:(p:AzureRestorePoint)=>p.gfs.length ? p.gfs : ['No GFS flag']},
  {key:'type', title:'Point type', values:(p:AzureRestorePoint)=>[p.pointType || 'Unknown']},
  {key:'status', title:'Restore point status', values:(p:AzureRestorePoint)=>[pointStatus(p)]},
  {key:'tier', title:'Storage tier', values:(p:AzureRestorePoint)=>[p.tier || 'Not reported']},
  {key:'policy', title:'Job or policy', values:(p:AzureRestorePoint)=>[p.policyId || 'Unknown']},
]

export function pointList(detail:AzureObjectDetail, params:Pick<URLSearchParams,'get'|'getAll'>) {
  const names = new Map(detail.policies.map(p=>[p.id,p.name]))
  const needle = params.get('q')?.trim().toLowerCase(), date=params.get('date')
  const facets = pointFacets.map(field=>{
    const counts = new Map<string,number>()
    for (const row of detail.points) for (const value of field.values(row)) counts.set(value,(counts.get(value)??0)+1)
    const selected=params.getAll(field.key)
    return {...field, selected, options:Array.from(new Set([...counts.keys(),...selected]),value=>({
      value,label:field.key==='policy' ? names.get(value) ?? value : value, count:counts.get(value) ?? 0,
    }))}
  })
  const rows = detail.points.filter(p=>{
    if (date && !p.at.startsWith(date+'T')) return false
    if (needle && ![p.id,p.sessionId,p.at,p.kind,p.destination,p.pointType,p.tier,p.state,p.policyId,
      names.get(p.policyId || ''),pointStatus(p),p.region,...p.gfs].some(value=>value?.toLowerCase().includes(needle))) return false
    return facets.every(f=>!f.selected.length || f.values(p).some(value=>f.selected.includes(value)))
  })
  return {names,rows,facets,active:facets.reduce((n,f)=>n+f.selected.length,Number(!!needle)+Number(!!date))}
}

export function pointExport(detail:AzureObjectDetail, rows:AzureRestorePoint[]) {
  const names = new Map(detail.policies.map(policy=>[policy.id,policy.name]))
  return rows.map(point=>({
    'Object':detail.object.name,'Object type':detail.object.type,'Object ID':detail.object.id,
    'Subscription':detail.object.subscription,'Resource group':detail.object.resourceGroup,'Source region':detail.object.region,
    'Restore point ID':point.id,'Created UTC':point.at,'Protection':point.kind,'Type':point.pointType ?? null,
    'Status':pointStatus(point),'Destination':point.destination ?? null,'Point region':point.region ?? null,
    'Size bytes':point.sizeBytes ?? null,'Tier':point.tier ?? null,'GFS flags':point.gfs.join(', '),
    'Immutable until UTC':point.immutableTill ?? null,'Retrieval':point.retrieval ?? null,'Retrieved until UTC':point.retrievedUntil ?? null,
    'Job or policy':names.get(point.policyId || '') ?? null,'Policy ID':point.policyId ?? null,'Session ID':point.sessionId ?? null,
    'Complete history':detail.object.pointsComplete,'As of UTC':detail.asOf,
  }))
}
