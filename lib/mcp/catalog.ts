// Open Backup UI v1.5.0
import { z } from 'zod'
import { datasets, type McpPlatform } from './data-views'
import { extraDatasets } from './data-extra'
import { collection, field, page, project, type PageArgs } from './data-page'
import { outcomeRate } from '../overview/outcome-rate'
import { assessWorkload } from '../resilience/model'
import { capacityTrend } from '../forecast/model'
import { inspectionRowExclusions, inspectionSessionStatuses, inspectionWindows } from '../protection-inspection/model'
import { parseInspectionDays, inspectionRowFilters } from '../protection-inspection/query'

export type { McpPlatform } from './data-views'
export type McpReadRequest = { path: string }
export interface McpContext {
  sources: readonly McpPlatform[]
  read: (platform: McpPlatform, request: McpReadRequest) => Promise<unknown>
}

export class McpCatalogError extends Error {
  constructor(readonly code:'invalid_arguments'|'unknown_tool'|'source_unavailable', message:string) { super(message) }
}

const uuidPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const uuid = z.string().regex(new RegExp('^'+uuidPattern+'$', 'i'))
const objectId = z.string().min(1).max(2048).refine(id => id !== '.' && id !== '..' && !/[\\/\\\\?#\u0000-\u001f\u007f]/.test(id))
const tenantType = z.enum(['User','Group','Site','Team'])
const days = z.union([z.literal(1),z.literal(7),z.literal(14),z.literal(30)]).default(7)
const mode = z.enum(['jobs','objects']).default('jobs')
const range = z.union([z.literal(7),z.literal(30)]).default(7)
const offset = z.number().int().min(0).max(1000000).default(0)
const limit = z.number().int().min(1).max(50).default(20)
const paging = {offset,limit,search:z.string().max(128).optional()}
const inspectionMode = z.enum(['points','tasks','jobs'])
const inspectionDays = z.literal(inspectionWindows).default(7)
const filterText = (max:number) => z.string().min(1).max(max).regex(/^[^\u0000-\u001f\u007f]+$/u)
const inspectionPath = '/api/vbr/protection-inspection'
const alarmId = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)
const alarmRanges = ['24h','7d','30d','90d'] as const
const backupPlatforms = ['vbr','vbm'] as const
type BackupPlatform = typeof backupPlatforms[number]
const allDatasets = [...datasets, ...extraDatasets]

function queryPath(path:string, values:Record<string,string|number|string[]>) {
  const query = new URLSearchParams()
  for (const [key,value] of Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value]) query.append(key,String(item))
  }
  return path+'?'+query.toString()
}

// Transport checks the exact same route boundaries again immediately before issuing a read.
// Every query shape here has a fixed set of fields, including optional alarm template IDs.
export function isMcpReadPath(platform:McpPlatform, path:string):boolean {
  if (typeof path !== 'string' || path.length>8200 || !path.startsWith('/api/') || /[\\\\#\r\n]/.test(path)) return false
  if (allDatasets.some(row=>row.platform===platform && row.path===path)) return true
  const [route, query] = path.split('?')
  if (path.split('?').length > 2 || route.includes('%') || route.includes('..') || route.includes('//')) return false
  const params = new URLSearchParams(query)
  const keys = [...params.keys()]
  const shape = (...expected:string[])=> keys.length===expected.length && expected.every(k=>params.has(k)) && new Set(keys).size===keys.length
  const valid = (key:string, values:readonly string[])=>values.includes(params.get(key) ?? '')
  const isId = (key:string)=>uuid.safeParse(params.get(key)).success
  const positive = (key:string)=>/^[1-9]\d{0,15}$/.test(params.get(key) ?? '') && Number.isSafeInteger(Number(params.get(key)))
  const integer = (key:string, max:number)=>/^\d{1,7}$/.test(params.get(key) ?? '') && Number(params.get(key))<=max
  if (platform==='one') {
    if (route==='/api/one/reports')
      return shape('mode','id','sourceKey') && params.get('mode')==='definition' &&
        /^[a-f0-9]{64}$/.test(params.get('sourceKey') ?? '') &&
        (isId('id') || /^(?:saved-)?[1-9]\d{0,9}$/.test(params.get('id') ?? ''))
    if (route!=='/api/one/alarms') return false
    if (!query) return true
    if (shape('page','filters') && integer('page',100000))
      return alarmRanges.some(range=>params.get('filters')===JSON.stringify({range}))
    const detail = shape('detail','sourceKey','parent','child') || shape('detail','sourceKey','parent','child','template') && positive('template')
    return detail && params.get('detail')==='1' && /^[a-f0-9]{64}$/.test(params.get('sourceKey') ?? '') && positive('parent') && positive('child')
  }
  if (platform==='vro') return route==='/api/vro/plans' && shape('start','limit') && integer('start',1000000) && integer('limit',50) && Number(params.get('limit'))>0
  if (platform!=='vbr' && platform!=='vbm') return false
  const prefix='/api/'+platform
  if (platform==='vbm' && route===prefix+'/pulse-workloads' && query) return shape('summary') && valid('summary',['true'])
  if (route===prefix+'/pulse-summary' || route===prefix+'/pulse-workloads') return !query
  if (route===prefix+(platform==='vbr'?'/activity/protection-history':'/protection-history'))
    return shape('days','mode') && valid('days',['1','7','14','30']) && valid('mode',['jobs','objects'])
  if (route===prefix+(platform==='vbr'?'/protected-data':'/protected-operations') && shape('view')) return params.get('view')==='overview'
  const detail=(kind:string)=>new RegExp('^'+prefix+'/investigation/'+kind+'/'+uuidPattern+'$','i').test(route)
  if (platform==='vbr') {
    if (route===inspectionPath) {
      const common = ['format','mode','days','offset','limit']
      if (!valid('mode',inspectionMode.options) || parseInspectionDays(params.get('days')) === undefined ||
          !integer('offset',1000000) || !integer('limit',50) || Number(params.get('limit'))<1) return false
      if (!inspectionRowFilters(params,params.get('mode'))) return false
      const singleKeys = keys.filter(key => key !== 'status' && key !== 'hide')
      const inspectionShape = (...expected:string[]) => singleKeys.length === expected.length && expected.every(key => params.has(key))
      if (params.has('job') && !filterText(256).safeParse(params.get('job')).success) return false
      if (valid('format',['summary'])) {
        const optional = ['search','job','type'].filter(key=>params.has(key))
        return inspectionShape(...common,...optional) && ['search','type'].every(key=>
          !params.has(key) || filterText(128).safeParse(params.get(key)).success)
      }
      return valid('format',['evidence']) &&
        inspectionShape(...common,'rowId','evidenceDay','eventOffset','eventLimit',...(params.has('job')?['job']:[])) &&
        params.get('offset')==='0' && params.get('limit')==='1' &&
        filterText(256).safeParse(params.get('rowId')).success && z.iso.date().safeParse(params.get('evidenceDay')).success &&
        integer('eventOffset',1000000) && integer('eventLimit',50) && Number(params.get('eventLimit'))>0
    }
    if (new RegExp('^/api/vbr/workloads/'+uuidPattern+'$','i').test(route)) return !query
    if (route===prefix+'/operations') return shape('range') && valid('range',['7d','30d'])
    if (detail('jobs')) return shape('range') && valid('range',['7d','30d'])
    if (detail('sessions')) return !query
    return route===prefix+'/restore-points' && shape('objectId') && isId('objectId')
  }
  if (route===prefix+'/investigation/jobs' || detail('jobs')) return shape('days') && valid('days',['7','30'])
  if (detail('sessions')) return shape('jobId') && isId('jobId')
  return route===prefix+'/protected-operations' && shape('id','type') && tenantType.safeParse(params.get('type')).success && objectId.safeParse(params.get('id')).success
}

const jobFields='id name type backupType status lastResult lastStatus isEnabled isDisabled lastRun lastBackup nextRun repositoryId repositoryName organizationId objectsCount sessionId progressPercent schedulePolicy.type schedulePolicy.scheduleEnabled schedulePolicy.dailyTime schedulePolicy.dailyType'
const sessionFields='id name sessionType jobType jobId state status result.result result.isCanceled creationTime endTime parentSessionId originalSessionId mainSessionId progressPercent progress.duration progress.progressPercent progress.processedSize progress.transferredSize progress.bottleneck progress.processingRate statistics.processedObjects statistics.transferredDataBytes statistics.processingRateBytesPS statistics.bottleneck retryCount jobWillBeRetried'
const workloadFields='id name type platform category subtype subtypeLabel protected lastProtection status dueAt dueJobId minimumLateness'
const alarmFields='triggeredAlarmId triggeredSubAlarmId alarmId time status alarmName alarmType entityId entityName entityType bpServerId source region cityName repeatCount'
const pointFields='id backupId jobId repositoryId platformName creationTime backupTime type malwareStatus sessionId originalSize isDeleted isExchange isSharePoint isOneDrive isTeams isCopy isLongTermCopy immutabilityExpiresOn'

function entries(raw:unknown, key:string, fields:string, args:PageArgs, singleton=false, completeKey?:string) {
  const data = collection(raw,key,singleton,completeKey)
  return {available:data.available, complete:data.complete, ...page(data.rows,args,row=>project(row,fields))}
}
function read(ctx:McpContext, platform:McpPlatform, path:string) {
  if (!ctx.sources.includes(platform) || !isMcpReadPath(platform,path)) throw new McpCatalogError('source_unavailable','This data source or view is unavailable.')
  return ctx.read(platform,{path})
}
function outcomes(rows:unknown[], classify:(r:unknown)=>string, timestamp:(r:unknown)=>unknown) {
  const byDay = new Map<string,{success:number; warning:number; failed:number; other:number}>()
  for (const row of rows) {
    const at=timestamp(row)
    if (typeof at!=='string' || !Number.isFinite(Date.parse(at))) continue
    const day=new Date(at).toISOString().slice(0,10)
    const counts=byDay.get(day) ?? {success:0,warning:0,failed:0,other:0}
    const status=classify(row).toLowerCase()
    if (['success','succeeded'].includes(status)) counts.success++
    else if (['warning','warnings'].includes(status)) counts.warning++
    else if (['failed','error'].includes(status)) counts.failed++
    else counts.other++
    byDay.set(day,counts)
  }
  return [...byDay.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([day,counts])=>({day,...counts,succeededOrWarningPercent:outcomeRate(counts)}))
}
async function pulse(ctx:McpContext, p:BackupPlatform, window:number, unit:'jobs'|'objects') {
  const prefix='/api/'+p
  const saved=await read(ctx,p,prefix+'/pulse-summary')
  const historyKey='history.'+unit+':'+window
  const history=field(saved,historyKey+'.value')
  const inventoryPath=prefix+(p==='vbr'?'/protected-data':'/protected-operations')+'?view=overview'
  const historyPath=prefix+(p==='vbr'?'/activity/protection-history':'/protection-history')
  // A missing cold-cache section must not discard usable evidence from the same source.
  const [inventory, liveHistory, missed] = await Promise.all([
    field(saved,'inventory.value') ?? read(ctx,p,inventoryPath).catch(()=>null),
    history ? null : read(ctx,p,queryPath(historyPath,{days:window,mode:unit})).catch(()=>null),
    p==='vbm' ? read(ctx,p,prefix+'/pulse-workloads?summary=true').catch(()=>null) : field(saved,'missed'),
  ])
  let daily, historyCoverage
  if (history) {
    const evidence=collection(history,'days')
    daily=evidence.rows.map(row=>({...project(row,'day counts.success counts.warning counts.failed counts.other')}))
    historyCoverage=project(history,'available complete')
  } else {
    const data=collection(liveHistory,'rows')
    daily=outcomes(data.rows,row=>String(field(row,'outcome')),row=>field(row,'startedAt')).map(({day,success,warning,failed,other})=>({day,'counts.success':success,'counts.warning':warning,'counts.failed':failed,'counts.other':other}))
    historyCoverage={available:data.available,complete:data.complete}
  }
  const missedValue=field(missed,'value')
  const workloadGroups=entries(inventory,'groups','id label platform count',{offset:0,limit:50})
  const counts=collection(inventory,'groups').rows.map(group=>field(group,'count'))
  const totalWorkloads=workloadGroups.available && counts.every(count=>typeof count==='number') ?
    counts.reduce<number>((sum,count)=>sum+Number(count),0):null
  const totals={success:0,warning:0,failed:0,other:0}
  const rows=daily.map(row=>{
    const counts={success:0,warning:0,failed:0,other:0}
    for(const key of ['success','warning','failed','other'] as const) {
      const count=Number(row['counts.'+key as keyof typeof row] ?? 0)
      counts[key]=count
      totals[key]+=count
    }
    return {day:row.day,...counts,succeededOrWarningPercent:outcomeRate(counts)}
  })
  const timestamp=(key:string) => typeof field(saved,key)==='string' ? String(field(saved,key)).slice(0,64) : null
  return {platform:p,inventoryUpdatedAt:timestamp('inventory.updatedAt'), historyUpdatedAt:timestamp(historyKey+'.updatedAt'),
    workloads:{...workloadGroups,totalWorkloads},
    missed:missedValue?project(missedValue,'overdue awaitingFirst unknown complete'):null,
    missedUpdatedAt:project(missed,'updatedAt').updatedAt ?? null,
    history:{...historyCoverage,days:window,mode:unit,totals:historyCoverage.available?totals:null,
      succeededOrWarningPercent:historyCoverage.available?outcomeRate(totals):null,daily:rows}}
}

function define<T extends z.ZodObject>(name:string, description:string, schema:T, run:(args:z.output<T>,ctx:McpContext)=>Promise<unknown>) {
  return {name,description,schema,run:(input:unknown,ctx:McpContext)=>{
    const parsed=schema.safeParse(input)
    if (!parsed.success) throw new McpCatalogError('invalid_arguments','Invalid arguments for '+name+'. Check the tool input schema.')
    return run(parsed.data,ctx)
  }}
}
function availableTools(sources:readonly McpPlatform[]) {
  const platforms=backupPlatforms.filter(p=>sources.includes(p))
  const platform=z.enum(platforms as [BackupPlatform,...BackupPlatform[]])
  const tools=[]
  if (platforms.length) {
    tools.push(define('get_protection_overview','Protection Pulse workload totals, last-updated times, missed recovery points when saved, and daily outcomes. Omit platform to compare all connected backup platforms. Microsoft 365 supplies job outcomes only.',z.strictObject({platform:platform.optional(),days,mode}),async(args,ctx)=>{
      const selected=args.platform ? [args.platform] : platforms
      const values=await Promise.allSettled(selected.map(p=>pulse(ctx,p,args.days,args.mode)))
      if(values.every(v=>v.status==='rejected')) throw new McpCatalogError('source_unavailable','The selected Protection Pulse views could not be read.')
      return {sources:values.map((v,i)=>v.status==='fulfilled'?v.value:{platform:selected[i],available:false})}
    }))
    tools.push(define('list_workloads','Workload directory with latest protection, missed recovery point status, expected time and protecting jobs. Filter by workload type, name or job.',z.strictObject({platform,status:z.enum(['overdue','awaiting-first','current','unknown']).optional(),workloadType:z.string().max(100).optional(),jobId:uuid.optional(),...paging}),async(args,ctx)=>{
      const raw=await read(ctx,args.platform,'/api/'+args.platform+'/pulse-workloads')
      const data=collection(raw,'rows')
      function jobs(row:unknown) {return collection(row,'jobs').rows}
      return {platform:args.platform,...project(raw,'asOf'),available:data.available,complete:data.complete,...page(data.rows,args,row=>({...project(row,workloadFields),jobs:jobs(row).slice(0,20).map(job=>project(job,'id name')),jobCount:jobs(row).length}),row=>
        (!args.status || field(row,'status')===args.status) &&
        (!args.workloadType || ['type','category','subtype','subtypeLabel'].some(key=>String(field(row,key) ?? '').toLowerCase()===args.workloadType!.toLowerCase())) &&
        (!args.jobId || jobs(row).some(job=>String(field(job,'id')).toLowerCase()===args.jobId!.toLowerCase()))) }
    }))
    tools.push(define('get_workload_restore_points','Show retained recovery point metadata for one protected object. Use its exact object ID, and for Microsoft 365 also its object type.',z.strictObject({platform,id:objectId,objectType:tenantType.optional(),...paging}),async(args,ctx)=>{
      const vbr=args.platform==='vbr'
      if(vbr ? !uuid.safeParse(args.id).success : !args.objectType) throw new McpCatalogError('invalid_arguments',vbr?'Supply the VBR object UUID.':'Supply the Microsoft 365 object type.')
      const path=vbr ? queryPath('/api/vbr/restore-points',{objectId:args.id}) : queryPath('/api/vbm/protected-operations',{id:args.id,type:args.objectType!})
      const raw=await read(ctx,args.platform,path)
      return {platform:args.platform,object:project(field(raw,vbr?'subject':'object'),'id name displayName type platformName organizationId'),...entries(raw,vbr?'data':'points',pointFields,args,false,vbr?'pointsComplete':undefined)}
    }))
    tools.push(define('list_jobs','Find backup jobs, their IDs, last results, next runs and destinations.',z.strictObject({platform,...paging}),async(args,ctx)=>{
      const vbr=args.platform==='vbr'
      const raw=await read(ctx,args.platform,vbr?'/api/vbr/operations?range=7d':'/api/vbm/investigation/jobs?days=7')
      return {platform:args.platform,...entries(raw,'jobs',jobFields,args)}
    }))
    tools.push(define('get_job','Inspect one backup job. Returns its configuration summary, daily result counts and paginated run history over 7 or 30 days.',z.strictObject({platform,jobId:uuid,days:range,...paging}),async(args,ctx)=>{
      const vbr=args.platform==='vbr', base='/api/'+args.platform+'/investigation/jobs/'+args.jobId
      const raw=await read(ctx,args.platform,vbr?queryPath(base,{range:args.days+'d'}):queryPath(base,{days:args.days}))
      const data=collection(raw,'sessions')
      const id=args.jobId.toLowerCase()
      const candidates=vbr?[field(raw,'job')]:collection(raw,'jobs').rows
      const job=candidates.find(row=>String(field(row,'id')).toLowerCase()===id)
      const runs=data.rows.filter(row=>String(field(row,'jobId')).toLowerCase()===id)
      const result=(row:unknown)=>vbr && (field(row,'state')!=='Stopped' || field(row,'result.isCanceled')===true) ?
        'other' : String(field(row,vbr?'result.result':'status'))
      return {platform:args.platform,job:job?project(job,jobFields):null,days:args.days,
        daily:outcomes(runs,result,row=>field(row,'creationTime')),
        sessions:{available:data.available,complete:data.complete && runs.length===data.rows.length,
          ...page(runs,args,row=>project(row,sessionFields))}}
    }))
    tools.push(define('list_sessions','Search backup session records including job and session IDs, status and timing. For the Protection Pulse subset use get_protection_overview.',z.strictObject({platform,days:range,...paging}),async(args,ctx)=>{
      const path=args.platform==='vbr'?queryPath('/api/vbr/operations',{range:args.days+'d'}):queryPath('/api/vbm/investigation/jobs',{days:args.days})
      const raw=await read(ctx,args.platform,path)
      return {platform:args.platform,...entries(raw,'sessions',sessionFields,args)}
    }))
    tools.push(define('get_session','Inspect one job session. VBR includes item tasks and outcomes. Microsoft 365 includes processed-object statistics and log event timestamps and severities. Supply the parent job ID for Microsoft 365.',z.strictObject({platform,sessionId:uuid,jobId:uuid.optional(),...paging}),async(args,ctx)=>{
      const vbr=args.platform==='vbr', base='/api/'+args.platform+'/investigation/sessions/'+args.sessionId
      if(!vbr && !args.jobId) throw new McpCatalogError('invalid_arguments','Supply the Microsoft 365 parent job ID.')
      const raw=await read(ctx,args.platform,vbr?base:queryPath(base,{jobId:args.jobId!}))
      const session=field(raw,'session')
      if (String(field(session,'id')).toLowerCase()!==args.sessionId.toLowerCase() ||
          args.jobId && String(field(session,'jobId')).toLowerCase()!==args.jobId.toLowerCase())
        throw new McpCatalogError('source_unavailable','The source could not confirm this session and job.')
      return {platform:args.platform,session:project(session,sessionFields),
        ...(vbr?{tasks:entries(raw,'tasks',sessionFields+' type platformType scanState scanResult repositoryId restorePointId',args)}:
          {events:entries(raw,'logs','id creationTime endTime type',args)})}
    }))
  }
  const views=allDatasets.filter(row=>sources.includes(row.platform))
  if (views.length) {
    const dataset=z.enum(views.map(row=>row.name) as [string,...string[]])
    tools.push(define('list_views','Discover available Web UI datasets, source platforms and their operational questions.',z.strictObject({}),async()=>({views:views.map(({platform,name,description})=>({platform,name,description}))})))
    tools.push(define('read_view','Read a published inventory, infrastructure, security, licensing or reporting dataset. Use list_views to discover datasets. Search and page through the permitted fields.',z.strictObject({dataset,...paging}),async(args,ctx)=>{
      const view=views.find(row=>row.name===args.dataset)!
      const raw=await read(ctx,view.platform,view.path)
      const result=entries(raw,view.collection,view.fields,args,view.singleton,view.completeKey)
      if (view.moreKey) {
        const more=field(raw,view.moreKey)
        result.complete=result.complete && (more===false || more===null)
      }
      return {platform:view.platform,dataset:view.name,...project(raw,'fetchedAt'),...result}
    }))
  }
  if (sources.includes('vbr')) {
    addVbrAssessments(tools)
    addInspectionTools(tools)
  }
  if (sources.includes('one')) addOneTools(tools)
  if (sources.includes('vro')) {
    tools.push(define('list_recovery_plans','Veeam Recovery Orchestrator plans, readiness checks, last tests and upcoming schedules.',z.strictObject({offset,limit}),async(args,ctx)=>{
      const raw=await read(ctx,'vro',queryPath('/api/vro/plans',{start:args.offset,limit:args.limit}))
      const data=collection(raw,'data'), total=field(raw,'total')
      const items=data.rows.slice(0,args.limit).map(row=>project(row,'id name planType state stateName planMode resultName lastTestResult lastTestTime lastCheckResult lastCheckTime nearestFailoverScheduleTime nearestTestScheduleTime progress isRunning isStableState currentRunResult'))
      const next=args.offset+items.length
      return {available:data.available,total:typeof total==='number'?total:null,items, nextOffset:items.length && (typeof total==='number'?next<total:items.length===args.limit)?next:null}
    }))
  }
  return tools
}
type Tool = {name:string;description:string;schema:z.ZodObject;run:(args:unknown,ctx:McpContext)=>Promise<unknown>}

const workloadEvidence = z.object({
  id:z.string(),name:z.string(),platform:z.string().optional(),sourceName:z.string(),fetchedAt:z.string(),
  complete:z.boolean(),warnings:z.array(z.string()),points:z.array(z.object({
    id:z.string(),backupId:z.string(),creationTime:z.string(),type:z.string().optional(),malwareStatus:z.string().optional(),
    repositoryId:z.string().optional(),repositoryName:z.string().optional(),
  })),
})
function addVbrAssessments(tools:Tool[]) {
  tools.push(define('assess_workload','Check VBR recovery point freshness, recent repository copies and malware evidence for one workload against an RPO in hours. Unknown checks stay unknown.',z.strictObject({id:uuid,rpoHours:z.number().positive().max(8760).default(24)}),async(args,ctx)=>{
    const evidence=workloadEvidence.parse(await read(ctx,'vbr','/api/vbr/workloads/'+args.id))
    const assessment=assessWorkload(evidence,args.rpoHours)
    return {workload:project(evidence,'id name platform fetchedAt complete'),rpoHours:args.rpoHours,status:assessment.status,
      score:assessment.score,knownWeight:assessment.knownWeight,recentRepositories:assessment.recentRepositories,
      checks:assessment.checks,latest:assessment.latest?project(assessment.latest,'id backupId repositoryName creationTime malwareStatus'):null}
  }))
  tools.push(define('get_capacity_trend','Estimate VBR repository capacity growth and days to 80% usage using the same observation model as Capacity Forecast. Null estimates mean evidence is insufficient or 80% is not projected.',z.strictObject({repositoryId:uuid,days:z.number().int().min(1).max(90).default(30)}),async(args,ctx)=>{
    const raw=await read(ctx,'vbr','/api/vbr/forecast')
    const data=collection(raw,'observations',false,'historyAvailable')
    const sample=z.object({id:z.string(),at:z.string(),capacityGB:z.number().nonnegative(),freeGB:z.number().nonnegative()})
    const observations=data.rows.flatMap(row=>{
      const parsed=sample.safeParse(row)
      return parsed.success && parsed.data.id.toLowerCase()===args.repositoryId.toLowerCase() && Number.isFinite(Date.parse(parsed.data.at)) ? [parsed.data]:[]
    })
    const repositoryId=observations[0]?.id ?? args.repositoryId
    const trend=capacityTrend(observations,repositoryId,Date.now(),args.days)
    return {repositoryId,horizonDays:args.days,historyAvailable:field(raw,'historyAvailable')===true,samples:trend.history.length,
      latest:trend.history.length?project(trend.history[trend.history.length-1],'at capacityGB freeGB'):null,
      growthGBPerDay:trend.slope,daysTo80Percent:trend.daysTo80,
      projectedUsedBytes:trend.values.length ? trend.values[trend.values.length-1].bytes : null}
  }))
}

function addInspectionTools(tools:Tool[]) {
  const status = z.enum(inspectionSessionStatuses), hide = z.enum(inspectionRowExclusions)
  const common = {mode:inspectionMode, days:inspectionDays, jobId:filterText(256).optional(),
    status:z.union([status,z.array(status).min(1).max(inspectionSessionStatuses.length)]).optional(),
    hide:z.union([hide,z.array(hide).min(1).max(inspectionRowExclusions.length)]).optional()}
  const sessionsOnly = (args:{mode:string;status?:unknown;hide?:unknown}) => args.mode !== 'points' || (!args.status && !args.hide)
  tools.push(define('inspect_protection',
    'Read the daily VBR grid for 7 or 30 UTC days. In Workload Atlas, use points for retained restore points or tasks for per-workload backup sessions. In Job Atlas, use jobs for job runs. Search row names or filter by exact job ID and type. In tasks and jobs, status selects rows with any matching observed outcome and keeps their other runs. hide=empty requires an observed success, warning, failure or running session. hide=successOnly hides fully observed success-only rows. Using both requires a warning, failure or running session. Rows list observed days only. Missing evidence is possible on incompleteDates, or throughout an incomplete window if those dates are unavailable. Use nextOffset for more rows.',
    z.strictObject({...common, search:filterText(128).optional(), type:filterText(128).optional(), offset, limit}).refine(sessionsOnly),
    async(args,ctx)=>read(ctx,'vbr',queryPath(inspectionPath,{
      format:'summary', mode:args.mode, days:args.days, offset:args.offset, limit:args.limit,
      ...(args.search && {search:args.search}), ...(args.jobId && {job:args.jobId}), ...(args.type && {type:args.type}),
      ...(args.status && {status:args.status}), ...(args.hide && {hide:args.hide}),
    }))))
  tools.push(define('get_inspection_evidence',
    'Read the evidence behind one day in Workload Atlas or Job Atlas. Pass its exact row ID, UTC date, mode, window and optional job and row filters from inspect_protection. Returns all observed outcomes for that day and job selection with times, exact IDs, sizes and drill-down links. unconfirmedMatches lists native tasks whose workload identity is ambiguous, outside the confirmed totals. Use the respective nextOffset to page either list.',
    z.strictObject({...common, rowId:filterText(256), date:z.iso.date(), offset, limit:limit.default(10)}).refine(sessionsOnly),
    async(args,ctx)=>read(ctx,'vbr',queryPath(inspectionPath,{
      format:'evidence', mode:args.mode, days:args.days, offset:0, limit:1, rowId:args.rowId, evidenceDay:args.date,
      eventOffset:args.offset, eventLimit:args.limit, ...(args.jobId && {job:args.jobId}),
      ...(args.status && {status:args.status}), ...(args.hide && {hide:args.hide}),
    }))))
}

function addOneTools(tools:Tool[]) {
  tools.push(define('get_report_definition','Read the selected ONE report definition, its sections and input labels. Use a catalog ID or saved report ID.',z.strictObject({id:z.union([uuid,z.string().regex(/^(?:saved-)?[1-9]\d{0,9}$/)]),...paging}),async(args,ctx)=>{
    const list=await read(ctx,'one','/api/one/reports'), sourceKey=field(list,'sourceKey')
    if(typeof sourceKey!=='string' || !/^[a-f0-9]{64}$/.test(sourceKey)) throw new McpCatalogError('source_unavailable','The report catalog could not be read.')
    const raw=await read(ctx,'one',queryPath('/api/one/reports',{mode:'definition',id:args.id,sourceKey}))
    return {template:project(field(raw,'template'),'id uid name pack infrastructure embedded offline'),parameters:entries(raw,'parameters','id name label type required visible min max',args),sections:entries(raw,'sections','id type name',args)}
  }))
  tools.push(define('list_alarms','Current Veeam ONE alarms, affected entities and severity, or daily historical counts. Search across the returned operational fields.',z.strictObject({view:z.enum(['current','daily']).default('current'),range:z.enum(alarmRanges).default('30d'),status:z.string().min(1).max(60).optional(),...paging}),async(args,ctx)=>{
    const raw=await read(ctx,'one',queryPath('/api/one/alarms',{page:0,filters:JSON.stringify({range:args.range})}))
    const data=collection(raw,args.view==='daily'?'days':'current')
    return {platform:'one',...project(raw,'fetchedAt'),available:data.available,complete:data.complete,...page(data.rows,args,row=>project(row,args.view==='daily'?'time status count':alarmFields),row=>!args.status || String(field(row,'status')).toLowerCase()===args.status.toLowerCase())}
  }))
  tools.push(define('list_alarm_history','Page through historical alarm transitions in the selected period. Returns 20 events per source page, newest first.',z.strictObject({range:z.enum(alarmRanges).default('30d'),page:z.number().int().min(0).max(100000).default(0)}),async(args,ctx)=>{
    const path=queryPath('/api/one/alarms',{page:args.page,filters:JSON.stringify({range:args.range})})
    const raw=await read(ctx,'one',path)
    const data=collection(raw,'history'), total=field(raw,'history.total'), items=data.rows.slice(0,20).map(row=>project(row,alarmFields))
    const more=typeof total==='number' ? args.page*20+items.length<total : items.length===20
    return {platform:'one',range:args.range,page:args.page,available:data.available,complete:data.complete,total:typeof total==='number'?total:null,
      nextPage:data.available && items.length && more ? args.page+1:null,items}
  }))
  tools.push(define('get_alarm','Investigate a Veeam ONE trigger using the parent and child IDs from list_alarms. Optionally include its alarm template ID.',z.strictObject({parentId:alarmId,childId:alarmId,templateId:alarmId.optional(),...paging}),async(args,ctx)=>{
    const snapshot=await read(ctx,'one','/api/one/alarms')
    const sourceKey=field(snapshot,'sourceKey')
    if(typeof sourceKey!=='string' || !/^[a-f0-9]{64}$/.test(sourceKey)) throw new McpCatalogError('source_unavailable','The Veeam ONE alarm source is unavailable.')
    const path=queryPath('/api/one/alarms',{detail:1,sourceKey,parent:args.parentId,child:args.childId,...(args.templateId?{template:args.templateId}:{})})
    const raw=await read(ctx,'one',path)
    const template=field(raw,'template.data')
    return {template:template?project(template,'id name type enabled predefined'):null,history:entries(raw,'history',alarmFields,args)}
  }))
}

export function listMcpTools(sources: readonly McpPlatform[]) {
  return availableTools(sources).map(({name,description,schema})=>{
    const inputSchema=z.toJSONSchema(schema,{target:'draft-7',io:'input'})
    return {name,description,inputSchema,annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}}
  })
}

export async function callMcpTool(name:string, args:unknown, context:McpContext) {
  const tool=availableTools(context.sources).find(t=>t.name===name)
  if (!tool) throw new McpCatalogError('unknown_tool','This tool is unavailable for the selected sources.')
  return tool.run(args ?? {},context)
}
