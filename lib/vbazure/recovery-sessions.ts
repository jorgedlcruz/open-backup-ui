// Open Backup UI v1.6.0
import { azureStatus, instant, readAzurePages, record, text } from './collect'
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
  state:string; status:AzureStatus; regions:string[]; resource:string; policy:string
  pointId:string; pointTime?:string; filesReady:boolean
}
export type RecoveryHistory = { asOf:string; complete:boolean; rows:RecoverySession[] }

export function recoverySessionHref(source:string, session:string) {
  return '/vbazure/restore?' + new URLSearchParams({source,session})
}

export async function collectRecoverySessions(read:AzureRead, days:7 | 30, now=new Date()):Promise<RecoveryHistory> {
  const start=new Date(now)
  start.setUTCHours(0,0,0,0)
  start.setUTCDate(start.getUTCDate()+1-days)
  const asOf=now.toISOString()
  // FromUtc is exclusive. Include midnight, then enforce the selected UTC window.
  const params=new URLSearchParams({FromUtc:new Date(start.getTime()-1000).toISOString().replace('.000Z','Z'), ToUtc:asOf})
  for (const value of Object.keys(types)) params.append('Types',value)
  const page=await readAzurePages(async(path,query)=>{
    params.set('Offset',String(query?.Offset))
    params.set('Limit',String(query?.Limit))
    const response=record(await read(path+'?'+params))
    // Stop immediately if the server ignores its type filters. Do not walk the
    // full backup history or report a successful but empty recovery result.
    if (Array.isArray(response.results) && response.results.some(row=>!isAzureRecoveryType(text(record(row).type)))) {
      return {...response,totalCount:undefined,limit:-1}
    }
    return response
  },'/jobSessions')
  let complete=page.complete
  const from=start.toISOString()
  const sessions=new Map<string,RecoverySession>()
  for (const row of page.items) {
    const id=text(row.id), type=text(row.type)
    if (!isAzureRecoveryType(type) || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) {
      complete=false
      continue
    }
    const at=instant(row.executionStartTime)
    if (at && (at < from || at > asOf)) continue
    const info=record(row.restoreJobInfo)
    const files=record(row.fileLevelRestoreJobInfo), share=record(row.fileShareFileLevelRestoreJobInfo)
    const retrieval=record(row.restorePointDataRetrievalJobInfo)
    // No FLR portal URLs, tokens, log bodies, initiator accounts or free-form reasons in list responses.
    sessions.set(id.toLowerCase(),{
      id,type,operation:types[type],at,end:instant(row.executionStopTime),
      state:text(row.status),status:azureStatus(row.status),
      resource:text(files.vmName) || text(share.fileShareName) || text(retrieval.instanceName),
      policy:text(info.backupPolicyDisplayName) || text(files.backupPolicyDisplayName) || text(share.backupPolicyDisplayName),
      regions:Array.isArray(row.regions) ? row.regions.map(text).filter(Boolean) : [],
      pointId:text(retrieval.restorePointId) || text(retrieval.sqlRestorePointId)
        || text(retrieval.cosmosDbRestorePointId) || text(retrieval.postgresFlexibleServerRestorePointId),
      pointTime:instant(files.restorePointCreatedDateUtc) || instant(share.restorePointCreatedDateUtc),
      filesReady:files.isFlrSessionReady === true,
    })
  }
  return {asOf, complete, rows:[...sessions.values()].sort((a,b)=>(b.at ?? '').localeCompare(a.at ?? '') || a.id.localeCompare(b.id))}
}
