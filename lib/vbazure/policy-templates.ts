// Open Backup UI v1.6.0
import type { AzureProtection, AzureRead } from './model'
import { instant, number, readAzurePages, record, rows, text } from './collect'
import { isAzureId } from './job-session'

export type TemplateKind = 'sla' | 'storage'
export type Option = {id:string;name:string}
type Destination = {kind:'Backup'|'Archive'; name:string; region?:string; target?:string}
export type Schedule = {
  kind:'Snapshot'|'Backup'|'Archive'; cadence:'Daily'|'Weekly'|'Monthly'; window?:string
  every?:number; unit:string; keep?:number; keepUnit:string; days:string[]; months:string[]; rule:string; date?:number
}
export type PolicyTemplate = Option & {
  description:string; modified?:string; assigned?:boolean; count?:number; protection:AzureProtection[]
  schedules:Schedule[]; destinations:Destination[]; met?:number; missed?:number; cbt?:boolean; healthCheck?:boolean
}
export type TemplateList = {
  source:Option; asOf:string; templates:PolicyTemplate[]; complete:boolean
}
export type PlacementOptions = {
  repositories:(Option & {archive:boolean; region:string; tier:string; encrypted:boolean; immutable:boolean})[]
  regions:Option[]; complete:boolean
}
export type Placement = {repository:string; mappings:{region:string;repository:string}[]}
export type Frequency = {interval:number; unit:'Hour'|'Minute'; days:number}
export type TemplateDraft = {name:string;description:string} & (
  {kind:'storage'; backup:Placement; archive?:Placement} |
  {kind:'sla'; snapshot?:Frequency; backup?:Frequency; met:number; missed:number; archiveMonths?:number; cbt:boolean}
)
export const templatePath = (kind:TemplateKind) => '/policyTemplates/'+(kind==='sla'?'slaTemplate':'storageTemplate')
export const intervals = [1,2,3,4,6,8,12,24]
export const minuteIntervals = [5,10,15,20,30]
export const months = ['January','February','March','April','May','June','July','August','September','October','November','December']

function strings(value:unknown) {
  return Array.isArray(value)?value.map(text).filter(Boolean):[]
}
function schedules(config:Record<string,unknown>) {
  const result:Schedule[]=[]
  for(const key of ['snapshot','backup'] as const) {
    const plan=record(config[key])
    const range=record(plan.executionWindow)
    const start=text(range.windowOpening), end=text(range.windowClosing)
    for(const period of ['daily','weekly','monthly','archive'] as const) {
      const setting=record(plan[period])
      if(setting.scheduleEnabled!==true) continue
      const rule=text(setting.monthlyType)||text(setting.dailyType)
      const monthly=period==='monthly'||period==='archive'
      result.push({
        kind:period==='archive'?'Archive':key==='snapshot'?'Snapshot':'Backup',
        cadence:period==='daily'?'Daily':period==='weekly'?'Weekly':'Monthly',
        every:number(setting.createEvery),unit:text(setting.createUnit),keep:number(setting.storeFor),keepUnit:text(setting.storeForUnit),
        days:monthly
          ? (['First','Second','Third','Fourth','Last'].includes(rule)?[text(setting.dayOfWeek)].filter(Boolean):[])
          : rule && rule!=='SelectedDays'?[]:strings(setting.selectedDays),
        months:strings(setting.selectedMonths),
        rule, date:rule==='SelectedDay'?number(setting.exactDay):undefined,
        window:start && end && start!==end ? start.slice(0,5)+' – '+end.slice(0,5) : undefined,
      })
    }
  }
  return result
}
function destinations(config:Record<string,unknown>) {
  const result:Destination[]=[]
  for(const kind of ['Backup','Archive'] as const) {
    const settings=record(config[kind.toLowerCase()+'Repository'])
    const name=text(settings.defaultRepositoryName)||text(settings.defaultRepositoryId)
    if(name)result.push({kind,name})
    for(const item of rows(settings.items)) {
      const region=text(item.regionName)||text(item.regionResourceId)
      const repository=text(item.repositoryName)||text(item.repositoryId)
      if(region && repository)result.push({kind,name:repository,region,target:text(item.repositoryRegionName)})
    }
  }
  return result
}

// Return only the fields the inventory needs. Appliance links, credentials and repository hints never leave the server.
export function templateRow(value:unknown,kind:TemplateKind):PolicyTemplate|undefined {
  const raw=record(value)
  const id=text(raw.id), name=text(raw.name)
  if(!isAzureId(id)||!name)return
  const sla=record(raw.slaConfiguration)
  const backup=record(sla.backup)
  const health=record(backup.healthCheckSchedule)
  const threshold=record(sla.threshold)
  const count=number(raw.assignedPolicies)
  const rules=kind==='sla'?schedules(sla):[]
  const targets=kind==='storage'?destinations(record(raw.storageConfiguration)):[]
  return {
    id,name,description:text(raw.description),modified:instant(raw.lastModifiedUtc),
    assigned:count!==undefined?count>0:typeof raw.isAssigned==='boolean'?raw.isAssigned:undefined,count,
    schedules:rules, destinations:targets,
    protection:[...new Set([...rules,...targets].map(r=>r.kind))],
    met:number(threshold.metTargetAbove),missed:number(threshold.missedTargetBelow),
    cbt:typeof backup.changeBlockTrackingEnabled==='boolean'?backup.changeBlockTrackingEnabled:undefined,
    healthCheck:typeof health.healthCheckEnabled==='boolean'?health.healthCheckEnabled:undefined,
  }
}

export async function listTemplates(read:AzureRead,kind:TemplateKind) {
  const page=await readAzurePages(read,templatePath(kind))
  const templates=page.items.flatMap(raw=>templateRow(raw,kind)??[])
  return {templates,complete:page.complete && templates.length===page.items.length}
}

export async function templateAssignments(read:AzureRead,kind:TemplateKind,id:string) {
  if(!isAzureId(id))throw Error('Invalid template ID.')
  const page=await readAzurePages(read,templatePath(kind)+'/'+id+'/assignedProtectionPolicies')
  const policies=page.items.map(item=>({id:text(item.protectionPolicyId),name:text(item.protectionPolicyName)}))
    .filter(p=>isAzureId(p.id)&&p.name)
  return {policies,complete:page.complete && policies.length===page.items.length}
}

export async function placementOptions(read:AzureRead):Promise<PlacementOptions> {
  const [repos,locations]=await Promise.all([readAzurePages(read,'/repositories'),readAzurePages(read,'/cloudInfrastructure/regions')])
  const repositories=repos.items.filter(r=>isAzureId(text(r.id)) && text(r.name) && r.status==='Ready' &&
    record(r.repositoryOwnership).hasAnotherOwner!==true && ['Inferred','Hot','Cool','Cold','Archive'].includes(text(r.storageTier)))
    .map(r=>({id:text(r.id),name:text(r.name),region:text(r.regionName),tier:text(r.storageTier),archive:r.storageTier==='Archive',
      encrypted:r.enableEncryption===true,immutable:r.immutabilityEnabled===true}))
  const regions=locations.items.map(r=>({id:text(r.resourceId),name:text(r.name)})).filter(r=>r.id&&r.name)
  return {repositories,regions:[...new Map(regions.map(r=>[r.id,r])).values()],complete:repos.complete && locations.complete}
}
