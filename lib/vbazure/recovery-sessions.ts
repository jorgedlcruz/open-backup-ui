// Open Backup UI v1.6.0
import { azureStatus, instant, number, record, rows, text } from './collect'
import type { AzureRead, AzureStatus } from './model'

// v10 JobSessionFilterType values. File mounts and archive retrievals are
// independent sessions, so neither requires a preceding full restore.
const types = {
  RestoreDisks: 'Disk restore',
  RestoreVms: 'Virtual machine restore',
  FileLevelRestore: 'VM file recovery',
  SqlRestore: 'SQL database restore',
  FileShareRestore: 'File share restore',
  FileShareFileRestore: 'File share file recovery',
  ConfigurationRestoreStatus: 'Appliance configuration restore',
  VnetFullRestore: 'Virtual network restore',
  VnetGranularRestore: 'Network item restore',
  CosmosDbRestore: 'Cosmos DB restore',
  PostgresFlexibleServerRestore: 'PostgreSQL restore',
  RestorePointDataRetrieval: 'VM archive retrieval',
  SqlRestorePointDataRetrieval: 'SQL archive retrieval',
  CosmosDbRestorePointDataRetrieval: 'Cosmos DB archive retrieval',
  PostgresFlexibleServerRestorePointDataRetrieval: 'PostgreSQL archive retrieval',
}
export function isAzureRecoveryType(type:string): type is keyof typeof types {
  return Object.prototype.hasOwnProperty.call(types,type)
}

export type RecoverySession = {
  id:string; type:string; operation:string; at?:string; end?:string
  state:string; status:AzureStatus; regions:string[]; resource:string; target?:string; policy:string; saved?:boolean
  pointId:string; pointTime?:string; filesReady:boolean
}
export type RecoveryHistory = { asOf:string; complete:boolean; rows:RecoverySession[] }

export function recoverySessionHref(source:string, session:string) {
  return '/vbazure/restore?' + new URLSearchParams({source,session})
}

function label(value:unknown) {
  const name=text(value)
  return name.length<=512 && !/:\/\/|[\r\n]|[?&](?:token|sig)=/i.test(name) ? name : ''
}

// Whitelist display fields for both live and saved rows. Veeam's expanded
// resource can also contain links, account names, reasons and credentials.
export function recoveryRow(session:Record<string,unknown>):RecoverySession|undefined {
  const id=text(session.id), type=text(session.type)
  if (!isAzureRecoveryType(type) || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) return
  const embedded=record(session._embeddedResources)
  const info=record(session.restoreJobInfo)
  const params=record(embedded.vmRestoreParameters ?? embedded.sqlRestoreParameters ??
    embedded.restoreParameters ?? session.restoreSessionParameters ?? info)
  const config=record(params.configParameters)
  const vm=record(config.virtualMachine), database=record(config.database), disks=rows(config.disks)
  const files=record(session.fileLevelRestoreJobInfo), share=record(session.fileShareFileLevelRestoreJobInfo)
  const retrieval=record(session.restorePointDataRetrievalJobInfo)
  const regions=Array.isArray(session.regions) ? session.regions.map(label) : []
  const state=label(session.status), status=azureStatus(state), end=instant(session.executionStopTime)
  return {
    id,type,operation:types[type],at:instant(session.executionStartTime),end,state,status,
    resource:label(params.sourceVmName) || label(database.sourceDatabaseName) || label(files.vmName)
      || label(share.fileShareName) || label(retrieval.instanceName),
    target:label(vm.name) || label(database.databaseName) || (disks.length===1 ? label(disks[0].name) : '') || undefined,
    policy:label(params.backupPolicyDisplayName) || label(info.backupPolicyDisplayName)
      || label(files.backupPolicyDisplayName) || label(share.backupPolicyDisplayName),
    regions:[...new Set([...regions,label(vm.region),...disks.map(disk=>label(disk.region))].filter(Boolean))],
    pointId:label(retrieval.restorePointId) || label(retrieval.sqlRestorePointId)
      || label(retrieval.cosmosDbRestorePointId) || label(retrieval.postgresFlexibleServerRestorePointId),
    pointTime:instant(params.restorePointCreatedDateUtc) || instant(files.restorePointCreatedDateUtc) || instant(share.restorePointCreatedDateUtc),
    filesReady:type==='FileLevelRestore' && !end && status==='running' && state!=='Canceling' && files.isFlrSessionReady===true,
  }
}

export async function collectRecoverySessions(read:AzureRead, days:7 | 30 | 'all', now=new Date()):Promise<RecoveryHistory> {
  const asOf=now.toISOString()
  const params=new URLSearchParams()
  let from:string|undefined
  if (days!=='all') {
    const start=new Date(now)
    start.setUTCHours(0,0,0,0)
    start.setUTCDate(start.getUTCDate()+1-days)
    from=start.toISOString()
    // Veeam uses exclusive, whole-second UTC bounds. Filter locally as well.
    params.set('FromUtc',new Date(start.getTime()-1000).toISOString().replace('.000Z','Z'))
    params.set('ToUtc',new Date(now.getTime()+1000).toISOString().replace(/\.\d+Z$/,'Z'))
  }
  for (const value of Object.keys(types)) params.append('Types',value)
  params.append('Expand','RestoreParameters')
  params.append('Expand','DataRetrievalParameters')
  params.set('Limit','500')
  const sessions=new Map<string,RecoverySession>()
  let complete=true, finished=false, offset=0
  // Project each page before reading the next, so we never accumulate raw FLR
  // links and restore configurations for the entire appliance history.
  for (let page=0; page<100; page++) {
    params.set('Offset',String(offset))
    let response:Record<string,unknown>
    try {
      response=record(await read('/api/v10/jobSessions?'+params))
    } catch (error) {
      const code=number(record(error).status)
      if (code===401 || code===403 || code===409) throw error
      // Older versions may reject the optional expansion. Retry the same
      // page once, preserving the type filters, date bounds and offset.
      if (params.has('Expand') && code && [400,404,405,415,422,500,501].includes(code)) {
        params.delete('Expand')
        page--
        continue
      }
      break
    }
    if (!Array.isArray(response.results) || (response.offset!=null && response.offset!==offset)) break
    let ignoredFilter=false
    for (const item of response.results) {
      const raw=record(item), row=recoveryRow(raw)
      if (!row) {
        complete=false
        if (!isAzureRecoveryType(text(raw.type))) ignoredFilter=true
        continue
      }
      if (from && row.at && (row.at<from || row.at>asOf)) continue
      sessions.set(row.id.toLowerCase(),row)
    }
    // A server ignoring Types could otherwise cause an unbounded walk of
    // unrelated protection history. Keep verified rows and flag the gap.
    if (ignoredFilter) break
    const count=response.results.length, total=number(response.totalCount), limit=number(response.limit) ?? 500
    offset+=count
    if (total!=null ? offset===total : limit<0 || count<limit) { finished=true;break }
    if (!count || (total!=null && offset>total)) break
  }
  return {asOf, complete:complete && finished, rows:[...sessions.values()].sort((a,b)=>(b.at ?? '').localeCompare(a.at ?? '') || a.id.localeCompare(b.id))}
}
