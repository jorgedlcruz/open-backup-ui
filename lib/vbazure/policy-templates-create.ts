// Open Backup UI v1.6.0
import { z } from 'zod'
import { isAzureId } from './job-session'
import { intervals, minuteIntervals, months, type Frequency, type Placement, type PlacementOptions, type TemplateDraft } from './policy-templates'

const identifier=z.string().refine(isAzureId)
const placement=z.object({
  repository:identifier,
  mappings:z.array(z.object({repository:identifier,region:z.string().min(1).max(512)}).strict()).max(256),
}).strict().refine(v=>new Set(v.mappings.map(m=>m.region)).size===v.mappings.length)
const frequency=z.object({
  interval:z.number().int(),
  unit:z.enum(['Hour','Minute']),
  days:z.number().int().min(1).max(9999),
}).strict().refine(f=>(f.unit==='Hour'?intervals:minuteIntervals).includes(f.interval))
const percentage=z.number().int().min(0).max(100)
const metadata={name:z.string().trim().min(1).max(255).regex(/^[^\u0000-\u001f]+$/u), description:z.string().trim().max(2048)}
export const templateInput=z.object({
  source:z.string().min(1).max(128),
  confirmed:z.literal(true),
  draft:z.discriminatedUnion('kind',[
    z.object({...metadata,kind:z.literal('storage'),backup:placement,archive:placement.optional()}).strict(),
    z.object({...metadata,kind:z.literal('sla'),snapshot:frequency.optional(),backup:frequency.optional(),
      cbt:z.boolean(),met:percentage,missed:percentage,archiveMonths:z.number().int().min(1).max(999).optional()}).strict(),
  ]).refine(d=>d.kind==='storage' || (
    Boolean(d.snapshot || d.backup) && d.met>d.missed && d.backup?.unit!=='Minute' && (d.backup || (!d.archiveMonths && !d.cbt)))),
}).strict()

const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
function schedule(frequency:Frequency, backup:boolean) {
  return {
    daily:{scheduleEnabled:true,createEvery:frequency.interval,createUnit:frequency.unit,storeFor:frequency.days,storeForUnit:'Day'},
    weekly:{scheduleEnabled:false,dailyType:'SelectedDays',selectedDays:weekdays,storeFor:0,storeForUnit:backup?'Month':'Day'},
    monthly:{scheduleEnabled:false,monthlyType:'SelectedDay',exactDay:1,dayOfWeek:'Monday',selectedMonths:months,storeFor:0,storeForUnit:'Month'},
    executionWindow:{windowOpening:'00:00:00',windowClosing:'00:00:00'},
  }
}

// This endpoint creates definitions only. It cannot assign an existing policy or start a run.
export function templateBody(draft:TemplateDraft,options?:PlacementOptions): Record<string,unknown>|undefined {
  const base={name:draft.name,description:draft.description}
  if(draft.kind==='sla') {
    const {snapshot,backup,archiveMonths,cbt}=draft
    return {...base,slaConfiguration:{
      ...(snapshot && {snapshot:schedule(snapshot,false)}),
      ...(backup && {backup:{
        ...schedule(backup,true),
        archive:{scheduleEnabled:!!archiveMonths,selectedMonths:months,monthlyType:'FirstDay',
          storeFor:archiveMonths??12,storeForUnit:'Month'},
        healthCheckSchedule:{healthCheckEnabled:false,localTime:'0001-01-01T00:00:00Z',dayNumberInMonth:'First',
          daysOfWeek:['Monday'],dayOfMonth:1,months},
        changeBlockTrackingEnabled:cbt,
      }}),
      threshold:{metTargetAbove:draft.met,missedTargetBelow:draft.missed},
    }}
  }
  if(!options)return
  const regionIds=new Set(options.regions.map(r=>r.id))
  function target(plan:Placement,archive:boolean){
    const repos=new Set(options?.repositories.filter(r=>r.archive===archive).map(r=>r.id))
    if(!repos.has(plan.repository)||plan.mappings.some(m=>!repos.has(m.repository)||!regionIds.has(m.region)))return
    return {defaultRepositoryId:plan.repository,items:plan.mappings.map(m=>({regionResourceId:m.region,repositoryId:m.repository}))}
  }
  const backupRepository=target(draft.backup,false)
  const archiveRepository=draft.archive && target(draft.archive,true)
  if(!backupRepository || (draft.archive&&!archiveRepository))return
  return {...base,storageConfiguration:{backupRepository,...(archiveRepository && {archiveRepository})}}
}
