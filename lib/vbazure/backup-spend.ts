// Open Backup UI v1.6.0
import type { BackupResource } from './backup-resources'
import type { DailyCostSnapshot } from './cost-history'
import { comparePortfolio, matchedCosts, type AzureCharge, type AzureSpend } from './cost-variance'

type Kind = BackupResource['kind']
type Group = {name:string; subscription:string; kinds:Kind[]}
type GroupAmounts = Partial<Record<Kind,number>> & {total:number|null}
type Scope = {subscriptionId:string; name:string; groups:string[]}
type Discovery = {partial:boolean; resources:BackupResource[]}
type Entry = {line:AzureCharge; kind:Kind; group:number; subscription:number; inferred:boolean}
export type BackupAmounts = {
  currency:string
  groups:GroupAmounts[]
  total:number|null
  billed:{currency:string; amount:number}[]
  latest?:string
  appliance?:number
  window?:ReturnType<typeof matchedCosts>
}
export type BackupSpend = {
  groups:Group[]
  partial:boolean
  detailed:boolean
  matched:BackupAmounts
  withNames?:BackupAmounts
  namedAmount?:number
  confirmed:boolean
}

// Microsoft supplies these two amounts on the same charge. Never infer a
// conversion factor from unrelated charges or a rounded subscription total.
function price(line:AzureCharge,currency:string) {
  return line.currency===currency ? line.actual : currency==='USD' ? line.usd : undefined
}

export function usdComparison(spends:AzureSpend[],history:DailyCostSnapshot[],confirmed:boolean) {
  if (!spends.some(s=>s.days.some(d=>d.currency!=='USD'))) return
  const normalized:AzureSpend[]=[]
  for (const spend of spends) {
    if (!spend.lines && spend.days.length) return
    const days=new Map<string,number>()
    for (const line of spend.lines??[]) {
      const usd=price(line,'USD')
      if (usd==null) return
      days.set(line.date,(days.get(line.date)??0)+usd)
    }
    normalized.push({...spend,days:[...days].map(([date,actual])=>({date,actual,currency:'USD'}))})
  }
  return comparePortfolio(normalized,history,'USD',confirmed)
}

const snapshotName=/^veeam\.snapshot\.(?:[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|[a-f\d]{32})$/
const workerName=/^vba-[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/

// A deleted worker or expired snapshot may still appear on the bill. Limit
// name hints to an observed kind and group. Never match arbitrary VM names,
// worker prefixes, storage accounts or the protected object's disks.
function hint(parts:string[],group:Group):Kind|undefined {
  if (parts.length!==9) return
  const [, , , , , , provider,type,name]=parts
  if (provider==='microsoft.compute' && type==='snapshots' && group.kinds.includes('snapshot') && snapshotName.test(name)) return 'snapshot'
  if (!group.kinds.includes('worker') || !workerName.test(name.slice(0,40))) return
  const suffix=name.slice(40)
  if (provider==='microsoft.compute' && (
    (type==='virtualmachines' && !suffix) ||
    (type==='disks' && /^_(disk\d+|os_+1)_[\da-f-]{32,36}$/.test(suffix))
  )) return 'worker'
  if (provider==='microsoft.network' && type==='publicipaddresses' && /^[-_]?(pip|ip|publicip)[\da-f-]*$/.test(suffix)) return 'worker'
}

export function backupSpend(spends:AzureSpend[],scopes:Scope[],inventory:Discovery,
  history:DailyCostSnapshot[],confirmed:boolean):BackupSpend {
  const groups:Group[]=[]
  const indices=new Map<string,number>()
  const exact=new Map<string,Kind>()
  const selected=new Map(scopes.map(scope=>[scope.subscriptionId.toLowerCase(),scope]))
  for (const resource of inventory.resources) {
    const id=resource.subscriptionId.toLowerCase(),name=resource.group.toLowerCase()
    const scope=selected.get(id)
    if (!scope || (scope.groups.length && !scope.groups.some(g=>g.toLowerCase()===name))) continue
    const key=id+'/'+name
    let index=indices.get(key)
    if (index===undefined) {
      index=groups.length
      indices.set(key,index)
      groups.push({name:resource.group,subscription:scope.name,kinds:[]})
    }
    if (!groups[index].kinds.includes(resource.kind)) groups[index].kinds.push(resource.kind)
    if (resource.resourceId) exact.set(resource.resourceId.toLowerCase(),resource.kind)
  }

  const entries:Entry[]=[]
  const detailed=spends.every(spend=>!!spend.lines || !spend.days.length)
  spends.forEach((spend,subscription)=>{
    for (const line of spend.lines??[]) {
      if (!line.resourceId) continue
      const id=line.resourceId.toLowerCase()
      const parts=id.split('/')
      if (parts[2]!==scopes[subscription].subscriptionId.toLowerCase()) continue
      const group=indices.get(parts[2]+'/'+parts[4])
      if (group==null) continue
      const known=exact.get(id)
      const kind=known??hint(parts,groups[group])
      if (kind) entries.push({line,kind,group,subscription,inferred:!known})
    }
  })
  const direct=entries.filter(e=>!e.inferred && e.kind!=='appliance')
  const basis=direct.length?direct:entries
  const native=new Set(basis.map(e=>e.line.currency))
  const forecast=history.findLast(s=>s.complete && s.rows.length)?.rows[0].currency.toUpperCase()
  const canUseUsd=basis.every(e=>price(e.line,'USD')!=null)
  const currency=native.size===1 && (native.has(forecast??'USD') || !canUseUsd) ? [...native][0] : 'USD'
  const partial=inventory.partial || !detailed || direct.some(e=>price(e.line,currency)==null)

  function summarize(includeNames:boolean):BackupAmounts {
    const amounts:GroupAmounts[]=groups.map(()=>({total:null}))
    const billed=new Map<string,number>()
    const daily=new Map<string,{amount:number;subscriptions:Set<number>}>()
    let total:number|null=null,appliance:number|undefined
    for (const {line,kind,subscription,group,inferred} of entries) {
      if (inferred && !includeNames) continue
      const amount=price(line,currency)
      if (amount==null) continue
      const row=amounts[group]
      row[kind]=(row[kind]??0)+amount
      if (kind==='appliance') {
        appliance=(appliance??0)+amount
        continue
      }
      row.total=(row.total??0)+amount
      total=(total??0)+amount
      billed.set(line.currency,(billed.get(line.currency)??0)+line.actual)
      const day=daily.get(line.date)??{amount:0,subscriptions:new Set<number>()}
      day.subscriptions.add(subscription)
      day.amount+=amount
      daily.set(line.date,day)
    }
    const reported=new Map([...daily].map(([day,value])=>[day,{amount:value.amount,subscriptions:value.subscriptions.size}]))
    return {currency,groups:amounts,total,appliance,latest:[...daily.keys()].sort().at(-1),
      billed:[...billed].map(([currency,amount])=>({currency,amount})),
      window:partial || total==null ? undefined : matchedCosts(spends,history,currency,reported)}
  }
  const matched=summarize(false)
  const hints=entries.filter(e=>e.inferred)
  const withNames=hints.length && hints.every(e=>price(e.line,currency)!=null)?summarize(true):undefined
  return {groups,partial,detailed,matched,confirmed,withNames,
    namedAmount:withNames?.total==null?undefined:withNames.total-(matched.total??0)}
}
