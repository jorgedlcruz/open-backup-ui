// Open Backup UI v1.6.0
import type { AzureInventory, AzureObject } from './model'
import type { AzureRestorePoint } from './object-points'
import { restoreActions } from './restore-actions'

export const targets = [1,4,8,12,24,48,72,168,336,720]
export function targetHours(value:string|null) {
  const hours=Number(value)
  return targets.includes(hours) ? hours : 24
}

// Check available recovery actions, never the result of the last policy session.
// A disk-only point cannot recover an entire VM. A retrieved archive can qualify
// only while Veeam reports it ready for restoration.
export function directRecovery(point:AzureRestorePoint,asOf:number) {
  const actions=restoreActions(point,asOf)
  return point.source==='virtualMachines' ? actions.includes('vm') :
    actions.some(action=>action!=='retrieve')
}

export const readinessLabels = {
  missing:'No points', corrupted:'Corrupted only', stale:'Past target',
  archive:'Retrieval needed', limited:'Limited recovery', unknown:'Unconfirmed', ready:'Within target',
}
type Finding = keyof typeof readinessLabels
export type ReadinessRow = {
  id:string
  item:AzureObject
  finding:Finding
  reason:string
  point?:AzureRestorePoint
  ageMs?:number
}

function assess(item:AzureObject,asOf:number,hours:number):ReadinessRow {
  const retained=item.retained
  const latest=retained?.latest
  const result=(finding:Finding,reason:string,point=latest):ReadinessRow=>{
    const age=point ? asOf-Date.parse(point.at) : NaN
    return {id:item.id,item,finding,reason,point,ageMs:Number.isFinite(age) && age>=0 ? age : undefined}
  }
  if (!retained || !item.pointsComplete) return result('unknown','Incomplete point history')
  if (!latest) {
    if (retained.count) return result('unknown','Point details unavailable')
    return retained.corrupted ? result('corrupted','No intact point reported') : result('missing','Check protection settings')
  }
  if (!(Date.parse(latest.at)<=asOf)) return result('unknown','Check point timestamp')
  const point=directRecovery(latest,asOf) ? latest : retained.direct
  // The point drawer and restore API both require a UUID. A malformed ID
  // cannot establish readiness even when the appliance returned a date.
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test((point || latest).id)) {
    return {id:item.id,item,finding:'unknown',reason:'Invalid point identifier'}
  }
  if (point && directRecovery(point,asOf)) {
    const within=asOf-Date.parse(point.at)<=hours*3600000
    const reason=point!==latest ? 'Newer point has restrictions' :
      point.source==='fileShares' ? 'File recovery' : point.kind==='Archive' ? 'Retrieved archive' :
      within ? 'Direct restore available' : 'Check recent policy runs'
    return result(within?'ready':'stale',reason,point)
  }
  if (latest.retrieval==='Retrieving') return result('archive','Retrieval in progress')
  if (latest.kind==='Archive' || latest.tier==='Archive') return result('archive','Retrieve before restore')
  if (latest.source==='virtualMachines' && latest.hasOsDisk===false) return result('limited','OS disk excluded')
  if (latest.source==='cosmosDb/continuous') return result('limited','Use Veeam for point-in-time recovery')
  return result('unknown','Review the retained point')
}

export function readinessRows(inventory:AzureInventory,hours:number) {
  const asOf=Date.parse(inventory.asOf)
  const order=Object.keys(readinessLabels)
  return inventory.objects.map(item=>assess(item,asOf,hours)).sort((a,b)=>
    order.indexOf(a.finding)-order.indexOf(b.finding) || (b.ageMs??0)-(a.ageMs??0) ||
    a.item.name.localeCompare(b.item.name) || a.id.localeCompare(b.id))
}
