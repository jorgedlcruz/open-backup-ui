// Open Backup UI v1.6.0
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { VbrRecoveryError as RecoveryError } from '../recovery/error'
import { azureRead } from '../vbazure/service'
import { record } from '../vbazure/collect'
import { cartItems, verifyFileSelection } from './azure-file-selection'
import { withFileLease } from './file-lease'
import { RecoverySubmissions } from './recovery-submissions'
import { azureFileOperation, AzureSourceError, submitAzureFileRestore, type AzureClient } from './vbazure'

const id=z.string().uuid()
const scope=z.object({source:z.string().min(1),session:id})
const selection=scope.extend({items:cartItems,mode:z.enum(['Keep','Overwrite'])})
export const fileRestoreRequest=z.discriminatedUnion('step',[
  selection.extend({step:z.literal('review')}).strict(),
  selection.extend({step:z.literal('submit'),ticket:z.string().max(160),confirmation:z.string().min(1).max(2048),
    confirmed:z.literal(true)}).strict(),
  scope.extend({step:z.literal('status'),taskId:id}).strict(),
])
type Request=z.infer<typeof fileRestoreRequest>
const directory=path.join(process.cwd(),'data','azure-recovery','file-transfers')
const receipts=new RecoverySubmissions(directory,'vbazure/file-transfer')
const invalid=()=>new RecoveryError('The file selection, VM or recovery settings changed, or the review expired. Review the cart again.',409)
const uncertain=()=>new RecoveryError('Veeam did not confirm the file restore. Check the recovery session before trying again.',502,true)

function seal(client:AzureClient,input:z.infer<typeof selection>,vm:string,paths:string[],nonce:string,expiresAt:number) {
  return createHmac('sha256',client.scope).update(JSON.stringify([
    'vbazure/file-transfer/v1',nonce,expiresAt,input.source,input.session,vm,input.mode,input.items,paths,
  ])).digest()
}

// v10 also marks download-only mounts ready. A native browse requires an
// original-location service account and rejects those portal-only sessions.
async function checkOriginalLocation(client:AzureClient,session:string) {
  const check=await azureFileOperation(client,session,{path:'',offset:0,limit:1})
  if (!check.ok) {
    await check.body?.cancel()
    if (check.status===400) throw new AzureSourceError('Use an original-location session with an Azure VM restore account.',409)
    throw new AzureSourceError('Could not verify file recovery permissions.',check.status)
  }
  const page=record(await check.json())
  if (!Array.isArray(page.results)) throw new AzureSourceError('Could not verify the mounted file system.',502)
}

const taskStatus=z.object({
  restoreTaskId:id,
  results:z.array(z.object({path:z.string().min(1),status:z.enum(['Running','Success','Failed','Cancelled','Warning'])})),
})
async function readTask(client:AzureClient,session:string,taskId:string,expected:number) {
  const task=taskStatus.safeParse(await azureRead(client)('/api/v10/flr/'+session+'/restore/'+taskId+'/status'))
  if (!task.success || task.data.restoreTaskId!==taskId) throw new AzureSourceError('Veeam did not return the requested file restore task.',502)
  const {results}=task.data
  // A partial response may include only the already completed rows.
  const reported=new Set(results.map(({path})=>/^(?:[a-z]:|Volume\d+)[\\/]/i.test(path)
    ? path.replaceAll('\\','/').toLowerCase() : path))
  const finished=reported.size>=expected && results.every(row=>row.status!=='Running')
  return {results,finished,success:finished && results.every(row=>row.status==='Success')}
}

// The lease serializes starting a transfer and closing its mount. The marker
// survives a lost response or restart, and contains no file names or VM data.
function sessionMarker(client:AzureClient,session:string) {
  const key=createHmac('sha256',client.historyScope).update(session.toLowerCase()).digest('hex')
  return path.join(directory,key+'.task')
}

async function withSessionLease<T>(client:AzureClient,session:string,work:(marker:string)=>Promise<T>):Promise<T> {
  const marker=sessionMarker(client,session)
  const box=await withFileLease(marker+'.lock',10*60_000,async()=>({value:await work(marker)}))
  if (!box) throw new AzureSourceError('This recovery session is already processing a request. Refresh its status.',409)
  return box.value
}

const taskMarker=z.object({taskId:id,count:z.number().int().positive()})
async function activeTask(marker:string) {
  try {
    const state=await fs.readFile(marker,'utf8')
    if (state==='closing') throw new AzureSourceError('This session is closing. Refresh its status.',409)
    return taskMarker.parse(JSON.parse(state))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code==='ENOENT') return
    if (error instanceof AzureSourceError) throw error
    throw new AzureSourceError('The last file restore has no confirmed outcome. Check the session in Veeam.',409)
  }
}

async function requireIdle(client:AzureClient,session:string,marker:string) {
  const task=await activeTask(marker)
  if (!task) return
  if (!(await readTask(client,session,task.taskId,task.count)).finished) throw new AzureSourceError('Wait for the active file restore to finish.',409)
  await fs.unlink(marker)
}

export function withAzureFileStop<T>(client:AzureClient,session:string,stop:()=>Promise<T>) {
  return withSessionLease(client,session,async marker=>{
    await requireIdle(client,session,marker)
    const result=await stop()
    // Stop can be acknowledged before the appliance changes its Running state.
    await fs.writeFile(marker,'closing',{flag:'wx',mode:0o600})
    return result
  })
}

async function dispatch(client:AzureClient,session:string,paths:string[],mode:'Keep'|'Overwrite',marker:string) {
  await fs.writeFile(marker,'pending',{flag:'wx',mode:0o600})
  try {
    const response=await submitAzureFileRestore(client,session,paths,mode)
    if (!response.ok) {
      await response.body?.cancel()
      if ([400,401,403,404,409,415,422].includes(response.status)) {
        throw new RecoveryError('Veeam rejected the file restore (HTTP '+response.status+'). Check the session and restore account.',response.status)
      }
      throw uncertain()
    }
    const task=id.safeParse(record(await response.json()).restoreTaskId)
    if (!task.success) throw uncertain()
    await fs.writeFile(marker,JSON.stringify({taskId:task.data,count:paths.length}),{mode:0o600})
    return {sessionId:task.data}
  } catch (error) {
    if (error instanceof AzureSourceError || (error instanceof RecoveryError && !error.uncertain)) {
      await fs.unlink(marker)
      throw new RecoveryError(error.message,error.status)
    }
    throw uncertain()
  }
}

export async function runFileRestore(client:AzureClient,input:Request) {
  if (client.id!==input.source) throw new AzureSourceError('Select the original Azure appliance for this session.',409)
  const {session}=input
  if (input.step==='status') {
    const job=record(await azureRead(client)('/api/v10/jobSessions/'+session))
    if (job.id!==session || job.type!=='FileLevelRestore') throw new AzureSourceError('VM file recovery session not found.',404)
    const active=await activeTask(sessionMarker(client,session))
    return readTask(client,session,input.taskId,active?.taskId===input.taskId ? active.count : 1)
  }
  const {vm,paths}=await verifyFileSelection(client,input.source,session,input.items)
  if (!vm.trim()) throw new AzureSourceError('Veeam did not identify the original VM.',409)
  if (input.step==='review') {
    await checkOriginalLocation(client,session)
    const nonce=randomUUID(),expiresAt=Date.now()+10*60_000
    const ticket=[nonce,expiresAt,seal(client,input,vm,paths,nonce,expiresAt).toString('hex')].join('.')
    return {ticket,confirmation:vm,expiresAt}
  }
  const [nonce,expiry,proof,...extra]=input.ticket.split('.')
  if (extra.length || !id.safeParse(nonce).success || !/^\d{13}$/.test(expiry) || Number(expiry)<=Date.now() ||
      !/^[a-f0-9]{64}$/.test(proof) || !timingSafeEqual(Buffer.from(proof,'hex'),seal(client,input,vm,paths,nonce,Number(expiry)))) throw invalid()
  if (input.confirmation!==vm) throw new RecoveryError('Type the exact VM name to confirm the file restore.')
  return withSessionLease(client,session,async marker=>{
    const binding={secret:client.scope,sourceKey:client.id,principalKey:client.historyScope}
    const receipt=await receipts.submit(binding,session,nonce,input.mode,{vm,paths},async()=>{
      try {
        await requireIdle(client,session,marker)
        await checkOriginalLocation(client,session)
      } catch (error) {
        if (error instanceof AzureSourceError) throw new RecoveryError(error.message,error.status)
        throw new RecoveryError('Could not verify the recovery session. No file restore was started.',409)
      }
      if (Number(expiry)<=Date.now()) throw invalid()
      return dispatch(client,session,paths,input.mode,marker)
    })
    return {taskId:receipt.sessionId}
  })
}
