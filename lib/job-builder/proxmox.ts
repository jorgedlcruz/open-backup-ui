// Open Backup UI v1.5.0
import { z } from 'zod'
import { days, scheduleSchema, universalRetentionSchema, type Schedule } from './model'
import type { ProxmoxService } from '../server/vbr-proxmox-service'
import type { RecoverySend } from '../server/vbr-recovery'
import { VbrRecoveryError } from '../recovery/error'
import { TopologyRequestError } from '../topology/load'
import { readOperationsCollection } from '../operations/load'
import { vmwareCredentialLabel } from '../inventory-catalog/registration'

const uuid=z.string().uuid()
const name=z.string().trim().min(1).max(512)
const objectRef=z.object({id:name,clusterId:uuid,type:z.enum(['VirtualMachine','Cluster']).default('VirtualMachine')}).strict()
const guest=z.object({applicationAware:z.boolean(),indexing:z.boolean(),credentialId:z.union([uuid,z.literal('')])}).strict()
const maintenance=z.object({enabled:z.boolean(),days:z.number().int().min(1).max(9999)}).strict()
export const proxmoxJobRequest=z.object({
  action:z.enum(['validate','create']),sourceKey:z.string().min(1).max(256),name:z.string().trim().min(1).max(40),
  description:z.string().max(1024),includes:z.array(objectRef).min(1).max(500),repositoryId:uuid,
  retention:universalRetentionSchema,schedule:scheduleSchema,guest,maintenance,
}).strict().refine(input=>{
  const selected=new Set(input.includes.filter(obj=>obj.type==='Cluster').map(obj=>obj.clusterId))
  return new Set(input.includes.map(obj=>JSON.stringify([obj.clusterId,obj.type,obj.id]))).size===input.includes.length
    && input.includes.every(obj=>obj.type==='Cluster'?obj.id===obj.clusterId:!selected.has(obj.clusterId))
},'Choose either a whole Proxmox source or its individual VMs.')
export type ProxmoxJobRequest=z.infer<typeof proxmoxJobRequest>
const nativeDay=z.enum(['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'])
const cluster=z.object({id:uuid,name})
const item=z.object({type:z.string(),id:z.string().nullish(),clusterId:z.string().nullish(),subClusterId:z.string().nullish(),name:z.string().nullish(),
  size:z.number().nonnegative().nullish(),isAccessible:z.boolean().optional(),hasPermissions:z.boolean().optional()})
const inventoryPage=z.object({results:z.array(item),offset:z.number().int(),totalCount:z.number().int().nonnegative()})
const repository=z.object({id:uuid,name,isOnline:z.boolean().optional(),isReadOnly:z.boolean().optional()})
const credential=z.object({id:uuid,uniqueId:uuid.nullish(),username:z.string().nullish(),description:z.string().nullish(),type:z.string()})
const nativeSettings=z.object({
  mode:z.literal('Backup'),repositoryId:uuid.nullish(),retentionSettings:z.object({type:z.literal('Days'),daysToKeep:z.number().int().positive()}).passthrough(),
  scheduleSettings:z.object({enabled:z.boolean(),type:z.string(),
    weekly:z.object({startTime:z.string(),configuredDays:z.string(),selectedDays:z.array(nativeDay)}).passthrough(),
    periodic:z.object({interval:z.number(),mode:z.string()}).passthrough(),automaticRetry:z.boolean(),retryCount:z.number(),retryTimeDelay:z.number()}).passthrough(),
  gfsSettings:z.object({enabled:z.boolean(),weekly:z.object({enabled:z.boolean(),weeklyRetention:z.number()}).passthrough(),
    monthly:z.object({enabled:z.boolean(),monthlyRetention:z.number()}).passthrough(),yearly:z.object({enabled:z.boolean(),yearlyRetention:z.number()}).passthrough()}).passthrough(),
  syntheticFullSettings:z.object({enabled:z.boolean()}).passthrough(),activeFullSettings:z.object({enabled:z.boolean()}).passthrough(),
  deletedVmRetention:maintenance,guestProcessingSettings:z.object({enabled:z.boolean()}).passthrough(),
}).passthrough()
type NativeSettings=z.infer<typeof nativeSettings>
type JobAccess={service:ProxmoxService;send:RecoverySend;read:(path:string)=>Promise<unknown>}
async function repos(send:RecoverySend) {
  const result=await readOperationsCollection(path=>send(path),'/private-api/v1/repositories?excludeNoDirectBackup=true&excludeExtents=true&readOnlyFilter=false',repository,5000,undefined,true)
  if (!result.complete) throw new VbrRecoveryError('VBR could not return the full repository list.',502)
  return result.data.filter(r=>r.isOnline!==false && !r.isReadOnly).map(({id,name})=>({id,name}))
}
async function accounts(read:JobAccess['read']) {
  const result=await readOperationsCollection(read,'/api/v1/credentials',credential,5000,undefined,true)
  return result.data.filter(c=>['Standard','Linux','ManagedService'].includes(c.type))
    .map(c=>({id:c.uniqueId??c.id,type:c.type,name:vmwareCredentialLabel(c.username??c.id,c.description)}))
}
export async function proxmoxObjects(service:ProxmoxService, clusterIds:ReadonlySet<string>) {
  const objects=[]
  for (let offset=0;offset<50_000;) {
    const page=inventoryPage.parse(await service.inventory(offset,500))
    if (page.offset!==offset || (!page.results.length && offset<page.totalCount)) break
    for (const row of page.results) if ((row.type==='VirtualMachine' || row.type==='Cluster') && row.id && row.clusterId && row.name && clusterIds.has(row.clusterId)
      && row.hasPermissions===true && row.isAccessible===true) {
      objects.push({id:row.id,type:row.type,clusterId:row.clusterId,subClusterId:row.subClusterId??undefined,name:row.name,sizeBytes:row.size??null})
    }
    offset+=page.results.length
    if (offset>=page.totalCount) return objects
  }
  throw new VbrRecoveryError('VBR could not return the complete Proxmox VM list.',502)
}
function defaults(settings:NativeSettings) {
  const s=settings.scheduleSettings,g=settings.gfsSettings
  const schedule:Schedule={mode:s.enabled?(s.type==='Periodic'?'periodic':'daily'):'manual',time:s.weekly.startTime,
    days:s.weekly.configuredDays==='EveryDay'?[...days]:s.weekly.selectedDays.map(d=>d.toLowerCase() as Schedule['days'][number]),
    interval:s.periodic.interval,unit:s.periodic.mode==='EveryMinute'?'Minutes':'Hours',retry:s.automaticRetry,retryCount:s.retryCount,retryMinutes:s.retryTimeDelay}
  return {repositoryId:settings.repositoryId??'',retention:{retentionDays:settings.retentionSettings.daysToKeep,
    gfsWeeks:g.enabled&&g.weekly.enabled?g.weekly.weeklyRetention:0,gfsMonths:g.enabled&&g.monthly.enabled?g.monthly.monthlyRetention:0,
    gfsYears:g.enabled&&g.yearly.enabled?g.yearly.yearlyRetention:0},schedule,guest:{applicationAware:false,indexing:false,credentialId:''},maintenance:settings.deletedVmRetention}
}
export async function proxmoxJobOptions(access:JobAccess) {
  const [clusters,repositories,credentials,settings]=await Promise.all([
    access.service.clusters().then(value=>z.array(cluster).parse(value)),repos(access.send),accounts(access.read).catch(error=>{
      if (error instanceof TopologyRequestError && error.status===403) return []
      throw error
    }),
    access.service.jobDefaults().then(value=>nativeSettings.parse(value)),
  ])
  const values=defaults(settings)
  if (!repositories.some(repo=>repo.id===values.repositoryId)) values.repositoryId=''
  return {clusters,repositories,credentials,defaults:values}
}
const bad=(message:string)=>new VbrRecoveryError(message,400)
type SelectedObject={id:string;type:string;name:string;clusterId:string;subClusterId?:string}
function guestSettings(input:ProxmoxJobRequest['guest'],objects:SelectedObject[],account:{id:string;type:string}|undefined) {
  if (!input.applicationAware && !input.indexing) return {enabled:false}
  if (!account) throw bad('Select a saved guest processing credential.')
  const logs={useGuestCredentials:true,backupMinutesCount:15,retentionLogsType:'UntilBackupDeleted',keepDaysCount:15,
    shippingLogSettings:{autoSelection:true,shippingServerIds:[]}}
  const applicationSettings=objects.map(object=>({object,isIncluded:true,applicationAwareProcessingMode:'RequireSuccess',
    vssMode:'ProcessTransactionLogs',exclusionSettings:{enabled:false,fileExclusionMode:'Disabled',objectsToProcess:[]},
    msSqlSettings:{...logs,enabled:true,shippingLogsMode:'Always'},
    oracleSettings:{...logs,enabled:true,archivedLogsType:'DoNotDelete',deleteLogsHoursCount:24,deleteLogsGBsCount:20,backupLogsEnabled:false},
    postgreSqlSettings:{...logs,enabled:true,userType:'DbUserWithPassword',backupLogsEnabled:false,logsTemporaryLocationLinux:'',logsTemporaryLocationWindows:''},
    scriptingSettings:{enabled:true,scriptProcessingMode:'Disabled',windowsScripts:{preFreezeScriptPath:'',postThawScriptPath:''},
      linuxScripts:{preFreezeScriptPath:'',postThawScriptPath:''}},
  }))
  const indexingSettings=objects.map(object=>({object,isIncluded:true,
    windowsIndexingSettings:{enabled:true,type:'IndexAllExcept',indexingList:['%windir%','%ProgramFiles%','%ProgramFiles(x86)%','%ProgramFilesW6432%','%TEMP%']},
    linuxIndexingSettings:{enabled:true,type:'IndexAllExcept',indexingList:['/cdrom','/dev','/media','/mnt','/proc','/tmp','/lost+found']},
  }))
  return {enabled:true,applicationAwareProcessing:{enabled:input.applicationAware,settings:input.applicationAware?applicationSettings:[]},
    indexingSettings:{enabled:input.indexing,settings:input.indexing?indexingSettings:[]},
    guestInteractionProxySettings:{enabled:false,autoSelectEnabled:true,preferredProxyIds:[]},
    credentials:{credentialsId:account.id,credentialsType:account.type,credentials:objects.map(object=>({object,isIncluded:true}))}}
}
export async function submitProxmoxJob(input:ProxmoxJobRequest,access:JobAccess) {
  const {service}=access, selectedGuest=input.guest.applicationAware||input.guest.indexing
  const [native,inventory,repositories,credentials,validation]=await Promise.all([
    service.jobDefaults().then(value=>nativeSettings.parse(value)),proxmoxObjects(service,new Set(input.includes.map(vm=>vm.clusterId))),
    repos(access.send),selectedGuest?accounts(access.read):[],service.validateJobName(input.name),
  ])
  const nameCheck=z.object({isNameUnique:z.boolean(),isValid:z.boolean()}).parse(validation)
  if (!nameCheck.isNameUnique || !nameCheck.isValid) throw bad('Choose a valid, unique Proxmox job name.')
  if (!repositories.some(r=>r.id===input.repositoryId)) throw bad('Choose a repository available for direct backup.')
  const storage=z.object({result:z.string()}).parse(await access.send('/private-api/v1/jobs/validation/pluginPlatformStorage',{method:'POST',body:{backupRepositoryId:input.repositoryId}}))
  if (storage.result!=='Success') throw bad('VBR could not approve this repository for a Proxmox job.')
  const credential=credentials.find(c=>c.id===input.guest.credentialId)
  const byId=new Map(inventory.map(obj=>[JSON.stringify([obj.clusterId,obj.type,obj.id]),obj]))
  const objects=input.includes.map(ref=>{
    const obj=byId.get(JSON.stringify([ref.clusterId,ref.type,ref.id]))
    if (!obj) throw bad('A selected workload is no longer available. Refresh the Proxmox inventory.')
    return {id:obj.id,type:obj.type,name:obj.name,clusterId:obj.clusterId,subClusterId:obj.subClusterId}
  })
  const r=input.retention,g=native.gfsSettings,s=input.schedule,schedule=native.scheduleSettings
  const useGfs=!!(r.gfsWeeks||r.gfsMonths||r.gfsYears)
  if (useGfs && !native.syntheticFullSettings.enabled && !native.activeFullSettings.enabled)
    throw bad('GFS retention requires an active or synthetic full backup schedule.')
  const settings={...native,name:input.name,description:input.description,includes:{objects},excludes:{objects:[]},repositoryId:input.repositoryId,
    deletedVmRetention:input.maintenance,retentionSettings:{type:'Days',daysToKeep:r.retentionDays},
    gfsSettings:{...g,enabled:useGfs,weekly:{...g.weekly,enabled:r.gfsWeeks>0,weeklyRetention:r.gfsWeeks||g.weekly.weeklyRetention},
      monthly:{...g.monthly,enabled:r.gfsMonths>0,monthlyRetention:r.gfsMonths||g.monthly.monthlyRetention},
      yearly:{...g.yearly,enabled:r.gfsYears>0,yearlyRetention:r.gfsYears||g.yearly.yearlyRetention}},
    guestProcessingSettings:guestSettings(input.guest,objects,credential),
    scheduleSettings:{...schedule,enabled:s.mode!=='manual',type:s.mode==='periodic'?'Periodic':'Weekly',
      weekly:{...schedule.weekly,startTime:s.time,configuredDays:s.days.length===7?'EveryDay':'SelectedDays',selectedDays:s.days.map(d=>d.charAt(0).toUpperCase()+d.slice(1))},
      periodic:{...schedule.periodic,interval:s.interval,mode:s.unit==='Hours'?'EveryHour':'EveryMinute'},automaticRetry:s.retry,retryCount:s.retryCount,retryTimeDelay:s.retryMinutes},
  }
  if (input.action==='validate') return {valid:true}
  const created=z.object({id:uuid}).safeParse(await service.createJob(settings))
  if (!created.success) throw new VbrRecoveryError('VBR could not confirm job creation. Check Jobs before trying again.',502,true)
  return {id:created.data.id,name:input.name}
}
