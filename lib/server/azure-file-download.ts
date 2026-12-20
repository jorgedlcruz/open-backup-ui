// Open Backup UI v1.6.0
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { AzureSourceError, type AzureClient } from './vbazure'
import { cartItems, verifyFileSelection } from './azure-file-selection'
import { downloadAzureArchive } from './azure-worker-download'

export const downloadRequest=z.object({
  source:z.string().min(1),session:z.string().uuid(),items:cartItems,prepare:z.literal(true).optional(),
}).strict()
type Selection=z.infer<typeof downloadRequest>
type Pending={expires:number;scope:string;input:Selection}
// A browser form permits streaming a large archive straight to disk. Its
// one-use handle contains neither guest paths nor the worker's credentials.
const runtime=globalThis as typeof globalThis & {
  azureFileDownloads?:{tickets:Map<string,Pending>;active:Set<string>}
}
const {tickets,active}=runtime.azureFileDownloads??={tickets:new Map<string,Pending>(),active:new Set<string>()}
const key=(client:AzureClient,session:string)=>client.scope+'/'+session.toLowerCase()
export function checkFileDownload(client:AzureClient,session:string) {
  if (active.has(key(client,session))) throw new AzureSourceError('Wait for the current file download to finish.',409)
}
export function redeemDownload(client:AzureClient,ticket:string):Selection {
  const pending=tickets.get(ticket)
  if (!pending || pending.scope!==client.scope || pending.expires<=Date.now()) {
    throw new AzureSourceError('This download link expired. Download the cart again.',409)
  }
  tickets.delete(ticket)
  return {...pending.input,prepare:undefined}
}

export async function downloadFiles(client:AzureClient,input:Selection,signal:AbortSignal) {
  const {source,session,items}=input
  const {vm,link,pointTime}=await verifyFileSelection(client,source,session,items,'download')
  const filename='recovered-'+vm.replace(/[^A-Za-z0-9_.-]/g,'-').slice(0,64)+'-'+session.slice(0,8)+'.zip'
  checkFileDownload(client,session)
  if (input.prepare) {
    const now=Date.now()
    for (const [id,entry] of tickets) if (entry.expires<=now) tickets.delete(id)
    if (tickets.size>=64) throw new AzureSourceError('Too many pending downloads. Try again in a minute.',429)
    const ticket=randomUUID()
    tickets.set(ticket,{expires:now+60_000,scope:client.scope,input})
    const cleanup=setTimeout(()=>tickets.delete(ticket),60_000)
    cleanup.unref?.()
    return {ticket,filename}
  }
  const id=key(client,session)
  active.add(id)
  const release=()=>{active.delete(id)}
  try {
    const stream=await downloadAzureArchive({link,session,pointTime,items},signal,release)
    return new Response(stream,{headers:{
      'Content-Type':'application/zip','Content-Disposition':'attachment; filename="'+filename+'"',
      'X-Content-Type-Options':'nosniff','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',
    }})
  } catch (error) {
    release()
    throw error
  }
}
