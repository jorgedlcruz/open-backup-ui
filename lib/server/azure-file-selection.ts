// Open Backup UI v1.6.0
import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { AzureSourceError, type AzureClient } from './vbazure'
import { azureRead } from '../vbazure/service'
import { azureStatus, instant, record, text } from '../vbazure/collect'

export function vmFileSession(session:Record<string,unknown>) {
  if (session.type!=='FileLevelRestore') return
  const info=record(session.fileLevelRestoreJobInfo)
  // The appliance can fill executionStopTime while the worker is still closing.
  const stopping=session.status==='Canceling'
  const active=stopping || (!instant(session.executionStopTime) && azureStatus(session.status)==='running')
  return {
    vm:text(info.vmName),objectId:text(info.vmId) ? 'virtualMachines:'+text(info.vmId) : undefined,
    pointTime:instant(info.restorePointCreatedDateUtc),active,stopping,
    ready:active && !stopping && info.isFlrSessionReady===true,
  }
}

const windows=/^(?:[a-z]:|Volume\d+)[\\/]/i
function selectable(path:string) {
  if (path.length>32767 || /[\x00-\x1f]/.test(path)) return false
  const win=windows.test(path)
  if (!win && !path.startsWith('/')) return false
  const parts=win ? path.split(/[\\/]/).slice(1) : path.slice(1).split('/')
  return parts.every(part=>part && part!=='.' && part!=='..' &&
    (win ? !/[:*?"<>|]|[. ]$/.test(part) : !part.includes('\\')))
}
const cartItem=z.object({
  type:z.enum(['File','Folder']),path:z.string().refine(selectable),token:z.string().regex(/^[0-9a-f]{64}$/),
}).strict()
export const cartItems=z.array(cartItem).min(1).max(100)

// Bind a selection to a path returned by the appliance, not free-form client input.
// The live VM session is immutable with respect to the source and restore point.
export function fileItemToken(client:AzureClient,session:string,path:string,type:string,downloadOnly=false) {
  if (!selectable(path)) return
  const scope=downloadOnly ? 'azure-cart-download-v1' : 'azure-cart-v1'
  return createHmac('sha256',client.scope).update(JSON.stringify([scope,client.id,session,path,type])).digest('hex')
}

export async function verifyFileSelection(client:AzureClient,source:string,session:string,items:z.infer<typeof cartItems>,purpose:'restore'|'download'='restore') {
  if (source!==client.id) throw new AzureSourceError('Select the original Azure appliance for this session.',409)
  const normalized=new Set<string>()
  for (const {path,type,token} of items) {
    const accepts=(proof?:string)=>proof && token.length===proof.length && timingSafeEqual(Buffer.from(proof),Buffer.from(token))
    if (!accepts(fileItemToken(client,session,path,type)) &&
        !(purpose==='download' && accepts(fileItemToken(client,session,path,type,true)))) {
      throw new AzureSourceError('The file selection is no longer valid. Reopen the folder and add the items again.',409)
    }
    const key=windows.test(path) ? path.replaceAll('\\','/').toLowerCase() : path
    for (const other of normalized) {
      if (other===key || other.startsWith(key+'/') || key.startsWith(other+'/')) {
        throw new AzureSourceError('Remove duplicate items and items already included in a selected folder.',400)
      }
    }
    normalized.add(key)
  }
  const job=record(await azureRead(client)('/api/v10/jobSessions/'+session))
  const info=vmFileSession(job)
  if (job.id!==session || !info) throw new AzureSourceError('VM file recovery session not found.',404)
  if (!info.vm || !info.ready) throw new AzureSourceError('This file recovery session is no longer ready.',409)
  return {vm:info.vm,paths:items.map(item=>item.path),link:record(record(job.fileLevelRestoreJobInfo).flrLink),pointTime:info.pointTime}
}
