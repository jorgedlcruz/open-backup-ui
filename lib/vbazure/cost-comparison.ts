// Open Backup UI v1.6.0
import type { BackupAmounts } from './backup-spend'
import type { AzureCostHistory, DailyCostRow } from './cost-history'
import type { CostFilters } from './costs'
import { costRegion } from './cost-regions'

export type CostPair = {actual:number; forecast:number}
type Breakdown = Map<string,CostPair>
type ComparisonDay = CostPair & {regions:Breakdown; policies:Breakdown; shared?:CostPair}
export type AtlasComparison = {
  start:string; end:string; days:number; approximate:boolean
  total:CostPair; regions:Breakdown; daily:Map<string, ComparisonDay>
  excluded:number
}

function add(target:Breakdown,key:string,pair:CostPair) {
  const previous=target.get(key)
  target.set(key,{forecast:(previous?.forecast??0)+pair.forecast,actual:(previous?.actual??0)+pair.actual})
}

function matches(row:DailyCostRow,filters:CostFilters,query:string) {
  return (!filters.policies.length || filters.policies.includes(row.policyId)) &&
    (!filters.regions.length || filters.regions.includes(row.region)) &&
    (!query || [row.policyName,row.region].some(value=>value.toLocaleLowerCase().includes(query)))
}

// Resolve ownership against the entire saved day BEFORE applying filters. Selecting
// one of two policies in a region can never give it all the shared worker charges.
export function atlasComparison(history:AzureCostHistory|undefined,view:BackupAmounts|undefined,
  filters:CostFilters):AtlasComparison|undefined {
  if (!history || !view?.days?.length || view.currency!==filters.currency) return
  const samples=new Map(history.snapshots.map(sample=>[sample.date,sample]))
  const query=filters.search.trim().toLocaleLowerCase()
  const daily=new Map<string,ComparisonDay>()
  const regions:Breakdown=new Map()
  const total={forecast:0,actual:0}
  let approximate=false, excluded=0
  for (const bill of view.days) {
    const sample=samples.get(bill.date)
    if (!sample?.complete || sample.unpricedPolicies || bill.date>=history.asOf.slice(0,10) ||
      !sample.rows.length || sample.rows.some(r=>r.currency!==view.currency || !Number.isFinite(r.total) || r.total<0)) continue
    if (daily.has(bill.date)) return
    const monthDays=new Date(Date.UTC(+bill.date.slice(0,4),+bill.date.slice(5,7),0)).getUTCDate()
    const sites=new Map<string,DailyCostRow[]>()
    for (const row of sample.rows) {
      const region=costRegion(row.region)
      if (region==='Unassigned') continue
      const bucket=sites.get(region)??[]
      bucket.push(row)
      sites.set(region,bucket)
    }
    const day:ComparisonDay={forecast:0,actual:0,regions:new Map(),policies:new Map()}
    const priced=new Set<DailyCostRow>()
    const pooled=new Set<DailyCostRow>()
    let outside=0
    for (const charge of bill.charges) {
      if (!Number.isFinite(charge.amount)) return
      const candidates=charge.region && sites.get(charge.region)
      if (!candidates) { outside+=charge.amount; continue }
      // Never reassign a retired policy's resource to its successor.
      const policy=charge.policyId?.toLowerCase()
      const owner=policy
        ? candidates.find(r=>r.policyId.toLowerCase()===policy)
        : candidates.length===1 ? candidates[0] : undefined
      if (charge.policyId && !owner) { outside+=charge.amount; continue }
      if (owner) {
        if (!matches(owner,filters,query)) continue
        const pair={actual:charge.amount,forecast:priced.has(owner)?0:owner.total/monthDays}
        priced.add(owner)
        add(day.policies,owner.policyId,pair)
        add(day.regions,owner.region,pair)
        approximate ||= charge.inferred || !charge.policyId
      } else {
        // Several policies share a location. Regional totals can still include
        // the charge once, while the policy table keeps it in a separate row.
        if (filters.policies.length || !candidates.every(row=>matches(row,filters,query))) continue
        day.shared??={actual:0,forecast:0}
        day.shared.actual+=charge.amount
        add(day.regions,candidates[0].region,{actual:charge.amount,forecast:0})
        for (const row of candidates) pooled.add(row)
        approximate ||= charge.inferred
      }
    }
    for (const row of pooled) {
      if (!day.shared || priced.has(row)) continue
      const forecast=row.total/monthDays
      day.shared.forecast+=forecast
      add(day.regions,row.region,{actual:0,forecast})
    }
    if (!day.regions.size) continue
    for (const [name,pair] of day.regions) {
      day.actual+=pair.actual
      day.forecast+=pair.forecast
      add(regions,name,pair)
    }
    daily.set(bill.date,day)
    total.forecast+=day.forecast
    total.actual+=day.actual
    excluded+=outside
  }
  if (!daily.size || !Number.isFinite(total.actual) || !Number.isFinite(total.forecast)) return
  const dates=[...daily.keys()].sort()
  return {start:dates[0],end:dates[dates.length-1],days:dates.length,approximate,regions,total,daily,excluded}
}
