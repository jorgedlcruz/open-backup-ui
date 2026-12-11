// Open Backup UI v1.5.0
import { loadOperations, readOperationsCollection } from '../operations/load'
import { isProtectionSession, type Collection } from '../operations/model'
import { validId } from '../investigation/model'
import { TopologyRequestError } from '../topology/load'
import { backupKey, backupSchema, objectSchema, rowsFrom } from '../protected-data/model'
import { protectedType,resourceLabel } from '../protected-data/cloud-types'
import { protectedVbrKinds, vbrInventory, vbrKind } from '../overview/inventory'
import { readVbrOwnerJobs, collectVbrHistoryOwners } from '../overview/vbr-history-owners'
import { classifyVbrHistory, historyCategory, loadVbrHistory, vbrHistoryPageSchema, vbrHistoryPath } from '../overview/load-history'
import { historyWindow, type HistoryDays, type HistoryMode, type HistoryResult } from '../overview/history'
import type { VbrHistoryOwners } from '../overview/vbr-history-owners'

type Read=(path:string)=>Promise<unknown>
export { loadOperations }

async function permitted<T>(work:Promise<Collection<T>>):Promise<Collection<T>> {
  try{return await work}
  catch(error){
    if(error instanceof TopologyRequestError && error.status===403)return {data:[],available:false,complete:false}
    throw error
  }
}

export async function consoleInventory(read:Read) {
  const [objects,backups]=await Promise.all([
    permitted(readOperationsCollection(read,'/api/v1/backupObjects',objectSchema,20000,backupKey)),
    permitted(readOperationsCollection(read,'/api/v1/backups',backupSchema)),
  ])
  const snapshot={data:objects.data,objectsComplete:objects.complete,latest:{},backups}
  const inventory=vbrInventory(snapshot)
  const retained=protectedVbrKinds(rowsFrom(snapshot))
  const rows=objects.data.map(o=>({id:o.id,backupId:o.backupId || '',name:o.name || o.id,
    category:vbrKind(o).category,protectedCategory:retained.get(o.id)?.category,subtype:vbrKind(o).subtype,type:resourceLabel(protectedType(o)),platform:o.platformName || '',points:o.restorePointsCount ?? null}))
  return {snapshot,inventory,rows,available:objects.available}
}

async function taskHistory(read:Read, days:HistoryDays, now:Date, owners:VbrHistoryOwners, sessions:HistoryResult) {
  const window=historyWindow(days,now)
  const schema=vbrHistoryPageSchema.shape.data.element
  const tasks=await readOperationsCollection(read,vbrHistoryPath('objects',window),schema,10_000,undefined,true)
  const parents=new Set<string>()
  const parentCategories=new Map<string,string>()
  for (const row of sessions.rows) {
    if (!row.sessionId) continue
    parents.add(row.sessionId)
    if (row.category) parentCategories.set(row.sessionId,row.category)
  }

  // A protection task can start today even though its parent started yesterday.
  // Resolve distinct missing parents with this session's grant, in bounded batches.
  const missing=[...new Set(tasks.data.filter(task=>isProtectionSession(task) && (task.type==='Backup' || task.type==='Replica'))
    .map(task=>task.sessionId).filter((id):id is string=>validId(id) && !parents.has(id)))]
  const lookupLimit=32
  let complete=owners.complete && sessions.complete && missing.length<=lookupLimit
  for(let offset=0;offset<Math.min(missing.length,lookupLimit);offset+=4) {
    await Promise.all(missing.slice(offset,offset+4).map(async id=>{
      try {
        const parent=schema.parse(await read('/api/v1/sessions/'+id))
        if (parent.id!==id) { complete=false; return }
        if (!parent.jobId || !isProtectionSession(parent) || !owners.jobIds.has(parent.jobId)) return
        parents.add(id)
        const category=historyCategory(parent,owners.jobCategories?.get(parent.jobId))
        if (category) parentCategories.set(id,category)
      } catch(error) {
        if (error instanceof TopologyRequestError && error.status===401) throw error
        complete=false
      }
    }))
  }
  return classifyVbrHistory(tasks,'objects',window,now,undefined,undefined,{...owners,parentIds:parents,parentCategories,complete})
}

export async function readConsoleDashboard(read:Read,days:HistoryDays,mode:HistoryMode,now=new Date()) {
  const [directory,jobs]=await Promise.all([consoleInventory(read),permitted(readVbrOwnerJobs(read))])
  const owners=collectVbrHistoryOwners(directory.snapshot,jobs,directory.snapshot.backups)
  let history:HistoryResult
  try {
    const sessions=await loadVbrHistory(read,'jobs',days,now,undefined,undefined,owners)
    history=mode==='objects' ? await taskHistory(read,days,now,owners,sessions) : sessions
  } catch(error) {
    if (!(error instanceof TopologyRequestError) || error.status!==403) throw error
    history={rows:[],available:false,complete:false,asOf:now.toISOString(),warnings:['The assigned VBR role does not grant access to these records.']}
  }
  const rows=history.rows.map(row=>({...row,href:'/overview/history?'+new URLSearchParams({days:String(days),mode,record:row.id})}))
    .sort((a,b)=>b.startedAt.localeCompare(a.startedAt))
  return {inventory:directory.inventory,inventoryAvailable:directory.available,history:{...history,rows}}
}
export type ScopedDashboard=Awaited<ReturnType<typeof readConsoleDashboard>>
export type ScopedWorkload=Awaited<ReturnType<typeof consoleInventory>>['rows'][number]
