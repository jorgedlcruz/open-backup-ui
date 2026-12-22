// Open Backup UI v1.6.0
import { createHmac, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { azureStatus } from '../vbazure/collect'
import { isAzureRecoveryType, recoveryRow, type RecoveryHistory, type RecoverySession } from '../vbazure/recovery-sessions'
import type { RecoveryProgress, RestoreContext, VmRecoveryDetails } from '../vbazure/recovery'
import type { AzureRestoreDraft } from '../vbazure/restore-spec'
import { replaceFile } from './atomic-file'
import { sessionVmDetails } from './azure-vm-details'
import type { AzureClient } from './vbazure'

const directory=path.join(process.cwd(),'data','azure-recovery','session-history')
const field=z.string().max(512).refine(value=>!/:\/\/|[\r\n]|[?&](?:sig|token)=/i.test(value))
// Never persist guest files, portal credentials, reasons or unfiltered logs.
const summary=z.object({
  id:z.string().uuid(),type:field.refine(isAzureRecoveryType),operation:field,
  at:z.iso.datetime().optional(),end:z.iso.datetime().optional(),state:field,
  resource:field,target:field.optional(),policy:field,regions:z.array(field),
  pointId:field,pointTime:z.iso.datetime().optional(),
})

function folder(client:AzureClient) {
  const key=createHmac('sha256',client.historyScope).update(client.id).digest('hex')
  return path.join(directory,key)
}

async function load(client:AzureClient,id:string):Promise<RecoverySession|undefined> {
  if (!z.string().uuid().safeParse(id).success) return
  try {
    const data=summary.parse(JSON.parse(await fs.readFile(path.join(folder(client),id.toLowerCase()+'.json'),'utf8')))
    if (data.id.toLowerCase()===id.toLowerCase()) {
      return {...data,status:azureStatus(data.state),saved:true,filesReady:false}
    }
  } catch { /* Missing, invalid or unreadable records cannot enable live actions. */ }
}

function combined(current:RecoverySession,previous?:RecoverySession) {
  if (!previous || previous.type!==current.type) return current
  return {...current,at:current.at || previous.at,resource:current.resource || previous.resource,
    target:current.target || previous.target,pointTime:current.pointTime || previous.pointTime,
    pointId:current.pointId || previous.pointId,policy:current.policy || previous.policy,
    regions:current.regions.length ? current.regions : previous.regions}
}

export async function rememberRecovery(client:AzureClient,row:RecoverySession,accepted=false) {
  const dir=folder(client),temp=path.join(dir,randomUUID()+'.tmp')
  try {
    const previous=await load(client,row.id)
    // A repeat receipt or an older active poll cannot undo a terminal result.
    if (previous && (accepted || previous.end && previous.status!=='running' && row.status==='running')) return
    const data=summary.parse(combined(row,previous))
    const json=JSON.stringify(data)
    if (previous && JSON.stringify(summary.parse(previous))===json) return
    await fs.mkdir(dir,{recursive:true,mode:0o700})
    await fs.writeFile(temp,json,{flag:'wx',mode:0o600})
    await replaceFile(temp,path.join(dir,data.id.toLowerCase()+'.json'))
  } catch {
    // A history write must never change the result of a native restore.
    await fs.unlink(temp).catch(()=>{})
  }
}

// A successful submission can precede Veeam listing the new session.
export function acceptedRecovery(context:RestoreContext,draft:AzureRestoreDraft,receipt:{sessionId:string;status?:string},
  vm?:VmRecoveryDetails) {
  const {point,object}=context
  const retrieval=point.source==='sql'?'Sql':point.source==='cosmosDb/repository'?'CosmosDb':
    point.source==='postgresFlexible'?'PostgresFlexibleServer':''
  const type={
    vm:'RestoreVms',disks:'RestoreDisks',sql:'SqlRestore',postgres:'PostgresFlexibleServerRestore',
    cosmos:'CosmosDbRestore',vnet:'VnetFullRestore',retrieve:retrieval+'RestorePointDataRetrieval',
    files:point.source==='fileShares'?'FileShareFileRestore':'FileLevelRestore',
  }[draft.operation]
  const row=recoveryRow({type,id:receipt.sessionId,status:receipt.status || 'Pending',executionStartTime:new Date().toISOString()})
  if (!row) return
  return {...row,resource:object.name,target:vm?.target.name,pointTime:point.at,pointId:point.id,
    regions:[...new Set([object.region,vm?.target.region || ''].filter(Boolean))]}
}

export async function mergeRecoveryHistory(client:AzureClient,native:RecoveryHistory,days:7|30|'all'):Promise<RecoveryHistory> {
  const current=new Map(native.rows.map(row=>[row.id.toLowerCase(),row]))
  const files=await fs.readdir(folder(client)).catch(()=>[] as string[])
  const start=new Date(native.asOf)
  start.setUTCHours(0,0,0,0)
  if (days!=='all') start.setUTCDate(start.getUTCDate()+1-days)
  const from=days==='all' ? '' : start.toISOString()
  for (let i=0;i<files.length;i+=16) {
    await Promise.all(files.slice(i,i+16).map(async file=>{
      if (!file.endsWith('.json')) return
      const id=file.slice(0,-5)
      const saved=await load(client,id)
      if (!saved) return
      const live=current.get(id)
      if (live) {
        current.set(id,combined(live,saved))
        if (live.state!==saved.state || live.end!==saved.end) await rememberRecovery(client,live)
      } else if (!saved.at || saved.at>=from && saved.at<=native.asOf) {
        current.set(id,saved)
      }
    }))
  }
  return {...native,rows:[...current.values()].sort((a,b)=>(b.at || '').localeCompare(a.at || '') || a.id.localeCompare(b.id))}
}

export async function archivedRecovery(client:AzureClient,id:string):Promise<RecoveryProgress|undefined> {
  const row=await load(client,id)
  if (!row) return
  const vmRestore=await sessionVmDetails(client,{id,type:row.type})
  if (vmRestore) {
    vmRestore.source.name ||= row.resource
    vmRestore.target.name ||= row.target
    vmRestore.pointTime ||= row.pointTime
  }
  return {sessionId:id,saved:true,vmRestore,started:row.at,ended:row.end,state:row.state,
    status:row.status==='running'?'other':row.status,resource:row.resource,operation:row.operation,log:[]}
}
