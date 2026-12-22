// Open Backup UI v1.6.0
import { instant, number, optionalReadFailure, readAzurePages, record, rows, text } from './collect'
import type { AzureInventory, AzureObject, AzurePolicy, AzureRead, AzureSession } from './model'
import { isAzureId } from './job-session'

type Raw = Record<string,unknown>
type Schedule = {cadence:string; kind:string; timing:string; retention:string; destination?:string}
type Destination = {name:string; region:string; scope:string; encryption?:boolean; immutable?:boolean}
export type JobObject = Pick<AzureObject,'id'|'name'|'type'|'region'|'resourceId'|'subscription'|'resourceGroup'|'sizeBytes'> &
  {retained:number; latest?:string; complete:boolean}
export type AzureJobDetail = {
  asOf:string; policy:AzurePolicy; sessions:AzureSession[]; objects:JobObject[]; templateThreshold?:number
  schedules:Schedule[]; storageTemplate?:string; destinations:Destination[]; warnings:string[]
  properties:[string,string][]; exclusions?:number; selection:string
}

function list(value:unknown) { return Array.isArray(value) ? value.map(text).filter(Boolean).join(', ') : '' }
function plural(value:unknown,unit:unknown) {
  const count = number(value), name = text(unit).toLowerCase().replace(/s$/,'')
  return count!==undefined && name ? count+' '+name+(count===1?'':'s') : ''
}
function hour(value:unknown) {
  return typeof value==='number' && value>=0 && value<=23 ? String(value).padStart(2,'0')+':00' : ''
}
function yes(value:unknown) { return typeof value==='boolean'?value:undefined }

// The appliance can return a default weekday and exact date even when neither applies.
function monthlyRule(rule:unknown, day:unknown, weekday:unknown) {
  if(rule==='SelectedDay') return 'Day '+day
  if(rule==='FirstDay'||rule==='LastDay') return rule
  return [text(rule),text(weekday)].filter(Boolean).join(' ')
}

function makeSchedules(policy:Raw, template:Raw) {
  const schedules:Schedule[] = []
  for (const cadence of ['Daily','Weekly','Monthly','Yearly']) {
    const item = record(policy[cadence.toLowerCase()+'Schedule'])
    for (const kind of ['Snapshot','Backup','Archive']) {
      const config = kind==='Backup' && item.targetRepositoryId ? item : record(item[kind.toLowerCase()+'Schedule'])
      if (!Object.keys(config).length) continue
      const retention = record(config.retention)
      const hours = Array.isArray(config.hours)?config.hours.map(hour).filter(Boolean).join(', '):hour(item.startTime)
      const months = Array.isArray(config.selectedMonths) && config.selectedMonths.length===12 ? 'Every month' : list(config.selectedMonths)
      const timing = [text(item.month),months,list(config.selectedDays)||list(item.selectedDays)||text(item.dailyType),
        item.yearlyLastDay?'Last day of year':monthlyRule(item.type,item.dayOfMonth,item.dayOfWeek),hours,
        kind==='Snapshot' && (number(item.runsPerHour)??0)>1 && item.runsPerHour+' runs per hour'].filter(Boolean).join(' · ')
      schedules.push({cadence,kind,timing,destination:text(config.targetRepositoryId),
        retention:plural(config.snapshotsToKeep,'snapshot')||plural(retention.timeRetentionDuration,retention.retentionDurationType)||
          plural(config.retentionYearsCount,'year')})
    }
  }
  for (const kind of ['Snapshot','Backup']) {
    const rules = record(template[kind.toLowerCase()])
    for (const cadence of ['Daily','Weekly','Monthly','Archive']) {
      const item = record(rules[cadence.toLowerCase()])
      if (!item.scheduleEnabled) continue
      const time = record(rules.executionWindow)
      const from = text(time.windowOpening), to = text(time.windowClosing)
      const timing = [item.createEvery && 'Every '+plural(item.createEvery,item.createUnit),
        list(item.selectedDays) || text(item.dailyType),list(item.selectedMonths),
        monthlyRule(item.monthlyType,item.exactDay,item.dayOfWeek),
        from && to && from!==to && from+' – '+to].filter(Boolean).join(' · ')
      schedules.push({cadence:cadence==='Archive'?'Monthly':cadence,kind:cadence==='Archive'?'Archive':kind,
        timing,retention:plural(item.storeFor,item.storeForUnit)})
    }
  }
  return schedules
}

function projectObjects(inventory:AzureInventory, policy:AzurePolicy):JobObject[] {
  return inventory.objects.filter(o=>o.policyIds.includes(policy.id)).map(o=>{
    const retained = o.points.filter(p=>p.policyId===policy.id && p.status==='retained')
    return {id:o.id, resourceId:o.resourceId, name:o.name, type:o.type, region:o.region, subscription:o.subscription,
      resourceGroup:o.resourceGroup, sizeBytes:o.sizeBytes, retained:retained.length, latest:retained[0]?.at,
      complete:o.pointsComplete && !o.points.some(p=>!p.policyId)}
  })
}

export async function collectJobDetail(read:AzureRead, inventory:AzureInventory, id:string):Promise<AzureJobDetail|null> {
  const job = inventory.policies.find(row=>row.id.toLowerCase()===id.toLowerCase())
  if (!job || !isAzureId(job.id)) return null
  const warnings = inventory.warnings.filter(message=>message.includes(job.type) || message.includes('session history') ||
    (job.mode==='SLA' && message.includes('SLA')))
  async function details(path:string, key:string, label:string):Promise<Raw> {
    try {
      const data = record(await read('/api/v10'+path))
      if (data.id===key) return data
    } catch (error) { optionalReadFailure(error) }
    warnings.push(label+' could not be verified.')
    return {}
  }
  const [config, template, storage, repositories] = await Promise.all([
    details(job.path==='/policy/vnet'?job.path:job.path+'/'+job.id,job.id,'Policy settings'),
    job.templateId && isAzureId(job.templateId) ? details('/policyTemplates/slaTemplate/'+job.templateId,job.templateId,'SLA template') : {},
    job.storageTemplateId && isAzureId(job.storageTemplateId)
      ? details('/policyTemplates/storageTemplate/'+job.storageTemplateId,job.storageTemplateId,'Storage template') : {},
    readAzurePages(read,'/repositories'),
  ])
  const sla = record(record(template).slaConfiguration)
  const schedules = makeSchedules(config,sla)
  const byId = new Map(repositories.items.map(r=>[text(r.id),r]))
  const targets = new Map<string,Destination>()
  function target(key:string,scope:string,name = '',item:Raw = {}) {
    if (!key && !name) return
    const repo = byId.get(key)??{}
    targets.set(scope+'/' + (key||name),{scope,name:name||text(repo.name)||key,
      region:text(item.repositoryRegionName)||text(repo.regionName),
      encryption:yes(item.repositoryEncryptionEnabled)??yes(repo.enableEncryption),
      immutable:yes(item.repositoryImmutabilityEnabled)??yes(repo.immutabilityEnabled)})
  }
  target(text(config.targetRepositoryId),'Backup')
  for (const row of schedules) {
    if (!row.destination) continue
    target(row.destination,row.kind)
    row.destination = text(byId.get(row.destination)?.name)||row.destination
  }
  for (const kind of ['Backup','Archive']) {
    const entry = record(record(record(storage).storageConfiguration)[kind.toLowerCase()+'Repository'])
    target(text(entry.defaultRepositoryId),kind+' · Default',text(entry.defaultRepositoryName))
    for (const item of rows(entry.items)) target(text(item.repositoryId),kind+' · '+text(item.regionName),text(item.repositoryName),item)
  }
  if (!repositories.complete && targets.size) warnings.push('Some repository details are unavailable.')
  const properties:[string,string][] = []
  function add(name:string,value:unknown) {
    if (value!==undefined && value!==null && value!=='') properties.push([name,
      typeof value==='boolean' ? value?'Enabled':'Disabled' : String(value)])
  }
  add('Retry count',number(record(config.retrySettings).retryCount))
  add('Application-aware snapshots',yes(record(config.snapshotSettings).applicationAwareSnapshot))
  add('Malware indexing',yes(record(config.malwareIndex).malwareIndexEnabled))
  add('Changed block tracking',yes(record(sla.backup).changeBlockTrackingEnabled))
  add('Health checks',yes(record(record(sla.backup).healthCheckSchedule??config.healthCheckSchedule).healthCheckEnabled))
  add('Continuous protection',text(config.continuousBackupType))
  add('Created',instant(config.creationTimeUtc))
  add('Last modified',instant(config.modificationTimeUtc))
  return {asOf:inventory.asOf, policy:job, sessions:inventory.sessions.filter(row=>row.policyId===job.id),
    objects:projectObjects(inventory,job), schedules, destinations:[...targets.values()], warnings, properties,
    exclusions:number(config.excludedItemsCount), selection:text(config.backupType),
    storageTemplate:text(record(storage).name), templateThreshold:number(record(sla.threshold).metTargetAbove)}
}
