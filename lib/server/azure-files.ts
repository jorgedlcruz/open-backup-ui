// Open Backup UI v1.6.0
import { z } from 'zod'
import { azureFileOperation, AzureSourceError, type AzureClient } from './vbazure'
import { azureRead } from '../vbazure/service'
import { instant, number, record, text } from '../vbazure/collect'
import { fileItemToken, vmFileSession } from './azure-file-selection'
import { withAzureFileStop } from './azure-file-restore'
import { checkFileDownload } from './azure-file-download'
import { browseWorker } from './azure-worker-download'
export { vmFileSession } from './azure-file-selection'

const requester = z.object({source:z.string().min(1),session:z.string().uuid()})
const limit = 100
const windowsRoot=/^(?:[a-z]:|Volume\d+)$/i
const windowsPath=/^(?:[a-z]:|Volume\d+)[\\/]/i
function validPath(path:string) {
  if (!path) return true
  return (windowsPath.test(path) || /^[\\/]/.test(path)) && !/[\x00-\x1f]/.test(path) &&
    !/^[\\/]{2}/.test(path) && !path.split(/[\\/]/).some(segment=>segment==='..'||segment==='.')
}
export const fileRequest = z.discriminatedUnion('action',[
  requester.extend({action:z.literal('browse'),path:z.string().max(32767).refine(validPath),
    offset:z.number().int().min(0).max(2147483647)}).strict(),
  requester.extend({action:z.literal('stop')}).strict(),
])

function fileItem(value:unknown,parent:string) {
  const row=record(value)
  const name=typeof row.name==='string' ? row.name : ''
  const type=row.type
  if (!name || (type!=='Folder' && type!=='File')) throw new AzureSourceError('Invalid item in this folder.',502)
  const itemPath=typeof row.itemPath==='string' ? row.itemPath : ''
  const base=parent.replace(/[\\/]+$/,'')
  const separator=windowsPath.test(parent) && !parent.includes('/') ? '\\' : '/'
  // Appliance versions may supply either the absolute item path or its parent.
  // At the Windows root v10 returns bare drive and volume names with itemPath="".
  // Descendants carry the parent path without a trailing separator (e.g. "C:").
  const path=!parent && windowsRoot.test(name) ? name+'\\' :
    itemPath && itemPath.replace(/[\\/]+$/,'')!==base ? itemPath :
    !parent && validPath(name) ? name : base+separator+name
  if (!validPath(path)) throw new AzureSourceError('The appliance returned an invalid recovery path.',502)
  return {name,path,type,size:type==='File' ? number(row.size) : undefined,modified:instant(row.lastModificationTime)}
}

export async function runFileRequest(client:AzureClient, input:z.infer<typeof fileRequest>,signal?:AbortSignal) {
  if (input.source!==client.id) throw new AzureSourceError('Select the original Azure appliance for this session.',409)
  // Never use the cached session list for a live browse or stop. The native
  // stop endpoint can also terminate backup jobs, so match both ID and type.
  const session=record(await azureRead(client)('/api/v10/jobSessions/'+input.session))
  const info=vmFileSession(session)
  if (session.id!==input.session || !info) throw new AzureSourceError('VM file recovery session not found.',404)
  if (!info.active || info.stopping) throw new AzureSourceError('File recovery has ended or is closing. Refresh this session.',409)
  if (input.action==='stop') {
    return withAzureFileStop(client,input.session,async()=>{
      checkFileDownload(client,input.session)
      const response=await azureFileOperation(client,input.session)
      await response.body?.cancel()
      if (response.status!==204) throw new AzureSourceError('The appliance did not confirm closure. Refresh the session to check its state.',response.ok?502:response.status)
      return {stopping:true}
    })
  }
  if (!info.ready) throw new AzureSourceError('The recovery worker is still preparing the file system.',409)
  const response=await azureFileOperation(client,input.session,{path:input.path,offset:input.offset,limit})
  if (!response.ok) {
    if (response.status===400) {
      const problem=record(await response.json().catch(()=>null))
      if (/service account id is not specified/i.test(text(problem.title))) {
        // v10 limits its browse endpoint to original-location sessions. The
        // download-only worker exposes the same mount through its own API.
        const link=record(record(session.fileLevelRestoreJobInfo).flrLink)
        const page=await browseWorker({link,session:input.session,pointTime:info.pointTime},input.path,input.offset,limit,signal)
        const items=page.items.map(row=>({...row,token:fileItemToken(client,input.session,row.path,row.type,true)}))
        return {...page,items,downloadOnly:true}
      }
    } else await response.body?.cancel()
    throw new AzureSourceError('The appliance could not open this folder (HTTP '+response.status+').',response.status)
  }
  const page=record(await response.json())
  if (!Array.isArray(page.results) || (page.offset!=null && page.offset!==input.offset)) {
    throw new AzureSourceError('The appliance returned an unexpected folder listing.',502)
  }
  const items=page.results.map(item=>{
    const row=fileItem(item,input.path)
    return {...row,token:fileItemToken(client,input.session,row.path,row.type)}
  })
  const total=number(page.totalCount)
  const pageSize=number(page.limit)
  const effective=pageSize && pageSize>0 ? pageSize : limit
  const hasMore=items.length>0 && (total===undefined ? items.length>=effective : input.offset+items.length<total)
  return {items,offset:input.offset,limit:effective,total,hasMore,downloadOnly:false}
}
