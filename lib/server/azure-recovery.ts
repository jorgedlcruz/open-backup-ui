// Open Backup UI v1.6.0
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import path from 'node:path'
import { z } from 'zod'
import { VbrRecoveryError as RecoveryError } from '../recovery/error'
import { RecoverySubmissions } from './recovery-submissions'
import { AzureSourceError, submitAzureRecovery, type AzureClient } from './vbazure'
import { azureRead } from '../vbazure/service'
import { getAzureObjectDetail, readAzureRestorePoint } from '../vbazure/object-detail'
import { azureStatus, instant, record, rows, text } from '../vbazure/collect'
import { getRestoreOptions } from '../vbazure/restore-options'
import { restoreActions, restoreModes } from '../vbazure/restore-actions'
import { buildRestoreSpec, restoreDraftSchema, type AzureRestoreDraft, type AzureRestoreSpec } from '../vbazure/restore-spec'
import { destinations, operations, type RecoveryProgress, type RecoveryReview, type RestoreContext } from '../vbazure/recovery'
import { isAzureRecoveryType, recoveryRow } from '../vbazure/recovery-sessions'
import { acceptedRecovery, archivedRecovery, rememberRecovery } from './azure-recovery-history'
import { vmFileSession } from './azure-files'
import { vmDetails, rememberVmDetails, sessionVmDetails } from './azure-vm-details'
import { observeVmRecovery, vmRuntime } from './azure-vm-runtime'
import { validateVmRestore, recoveryProblem } from './azure-vm-validation'

const id = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
const subject = z.object({ object: z.string().regex(/^[a-zA-Z]+:[\w-]{1,512}$/), point: id })
export const recoveryRequest = z.discriminatedUnion('step', [
  subject.extend({ step:z.literal('options'), selection:restoreDraftSchema.pick({
    operation:true, mode:true, serviceAccountId:true, subscriptionId:true, regionId:true, networkId:true,
  }).partial() }).strict(),
  subject.extend({ step:z.literal('review'), source:z.string(), draft:restoreDraftSchema }).strict(),
  subject.extend({ step:z.literal('submit'), source:z.string(), draft:restoreDraftSchema,
    ticket:z.string().min(1).max(160),
  }).strict(),
])
type Request = z.infer<typeof recoveryRequest>
const receipts = new RecoverySubmissions(path.join(process.cwd(), 'data', 'azure-recovery'), 'vbazure/restore')
const invalid = () => new RecoveryError('The review expired or the source or destination changed. Review your settings again.',409)

async function contextFor(client:AzureClient, input:Request):Promise<RestoreContext> {
  if ('source' in input && input.source !== client.id) throw invalid()
  const read = azureRead(client)
  const { object } = await getAzureObjectDetail(client, input.object)
  const { id, name, type, region, resourceGroup, subscription } = object
  const point = await readAzureRestorePoint(read, object, input.point).catch(error=>{
    if (error instanceof AzureSourceError) throw error
    throw new RecoveryError('This point could not be verified for the selected resource. Reopen Protected Data.',409)
  })
  const selection = input.step === 'options' ? input.selection : input.draft
  const available = restoreActions(point)
  if (!available.length || selection.operation && !available.includes(selection.operation)) {
    throw new RecoveryError('This point is unavailable for the selected recovery method.',409)
  }
  if (selection.mode && (!selection.operation || !restoreModes(selection.operation,point).includes(selection.mode))) {
    throw new RecoveryError('Select an available destination.')
  }
  const options = await getRestoreOptions(read,object,point,selection)
  const placement={name,region,resourceGroup,subscription}
  const runtime=point.source==='virtualMachines' && (input.step==='options' && !selection.operation ||
    input.step==='review' && selection.operation==='vm') ? await vmRuntime(client,placement,true) : undefined
  return {source:{id:client.id, name:client.name}, object:{id,type,...placement,runtime},point,options}
}

function reviewDetails(context:RestoreContext, draft:AzureRestoreDraft, spec:AzureRestoreSpec) {
  const {object, point, options} = context
  const {operation,mode} = draft
  const dest = record(spec.body.toAlternative)
  const disks = rows(spec.body.toAlternative)
  const location = disks[0] || dest
  const summary:[string,string][] = []
  function add(label:string, value?:string) { if (value) summary.push([label,value]) }
  add('Recovery',operations[operation])
  add('Resource',object.name || object.id)
  add('Restore point',point.at.replace('T',' ').replace(/(\.\d+)?Z$/,' UTC') + ' · ' + point.kind)
  add('Service account',options.serviceAccounts.find(a=>a.id===draft.serviceAccountId)?.name)
  if (operation === 'retrieve') {
    add('Retrieval priority',draft.priority)
    add('Keep online',draft.daysToKeep + (draft.daysToKeep === 1 ? ' day':' days'))
  } else {
    add('Destination',destinations[mode])
    if (mode === 'new') {
      add('Subscription',text(record(location.subscription).name) || options.subscriptions?.find(i=>i.id===draft.subscriptionId)?.name)
      add('Region',text(record(location.region).name) || options.regions?.find(i=>i.id===draft.regionId)?.name)
      add('Resource group',text(record(location.resourceGroup).name))
      add('Target',options.targets?.find(i=>i.id===draft.targetId)?.name)
      add(operation === 'vnet' ? 'Name suffix' : 'New name',operation === 'disks' ? undefined : draft.name)
      add('VM size',text(dest.vmSizeName))
      add('Zone',text(record(dest.availabilityZone).name))
      add('Virtual network',text(record(dest.virtualNetwork).name))
      add('Subnet',text(record(dest.subnet).name))
      add('Security group',text(record(dest.networkSecurityGroup).name))
      add('New disks', (operation === 'vm' ? [record(dest.osDisk),...rows(dest.dataDisks)] : disks).map(d=>text(d.name)).filter(Boolean).join(', '))
    } else if (mode === 'original') {
      add('Subscription',object.subscription)
      add('Resource group',object.resourceGroup)
      add('Region',object.region)
    }
    if (operation === 'disks') {
      const vm = options.snapshot
      const list = options.disks?.length ? options.disks : [...(vm?.osDisk ? [vm.osDisk] : []), ...(vm?.dataDisks ?? [])]
      add('Source disks',list.filter(d=>draft.diskIds?.includes(d.diskId)).map(d=>d.diskName).join(', '))
    }
    if (operation === 'vm') add('Power on after restore',draft.startVmAfterRestore ? 'Yes':'No')
    if (draft.enableEntraIdAuthentication) add('Authentication','Microsoft Entra ID')
    else add('Database account',options.accounts?.find(a=>a.id===draft.accountId)?.name)
  }
  add('Reason',draft.reason)
  return summary
}

// Bind the approval to the re-resolved native payload, the exact point, the connection
// and the operator's choices. The browser never supplies a native URL or request body.
function seal(client:AzureClient, context:RestoreContext, draft:AzureRestoreDraft, spec:AzureRestoreSpec,
  summary:[string,string][], nonce:string, expires:number) {
  return createHmac('sha256',client.scope).update(JSON.stringify(['vbazure/v1',nonce,expires,
    context.source.id,context.object.id,context.point.id,context.point.at,draft,spec,summary])).digest('hex')
}

export function prepareReview(client:AzureClient, context:RestoreContext, draft:AzureRestoreDraft, spec:AzureRestoreSpec,
  now=Date.now()):RecoveryReview {
  const nonce=randomUUID(), expiresAt=now+10*60_000
  const summary=reviewDetails(context,draft,spec)
  const ticket=[nonce,expiresAt,seal(client,context,draft,spec,summary,nonce,expiresAt)].join('.')
  return {ticket,expiresAt,summary,vmRestore:vmDetails(context,draft,spec)}
}

export function verifyReview(client:AzureClient, context:RestoreContext, draft:AzureRestoreDraft, spec:AzureRestoreSpec,
  ticket:string, now=Date.now()) {
  const [nonce,expires,proof,...rest] = ticket.split('.')
  if (!id.safeParse(nonce).success || !/^\d{13}$/.test(expires) || Number(expires)<=now ||
      !/^[a-f0-9]{64}$/.test(proof) || rest.length) throw invalid()
  const expected = seal(client,context,draft,spec,reviewDetails(context,draft,spec),nonce,Number(expires))
  if (!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(proof,'hex'))) throw invalid()
  return nonce
}

const uncertain = () => new RecoveryError('The appliance did not confirm the outcome. Check Azure Sessions before starting another restore.',502,true)
export async function acceptRestoreResponse(response:Response) {
  if (!response.ok) {
    if ([400,401,403,404,409,415,422].includes(response.status)) {
      const hint = await recoveryProblem(response)
      throw new RecoveryError('Azure rejected this recovery request (HTTP '+response.status+'). '+hint,response.status)
    }
    await response.body?.cancel().catch(()=>undefined)
    throw uncertain()
  }
  const session = record(await response.json().catch(()=>null))
  const sessionId = z.string().uuid().safeParse(session.id)
  if (!sessionId.success) throw uncertain()
  return {sessionId:sessionId.data, status:text(session.status)}
}

export async function runAzureRecovery(client:AzureClient, input:Request) {
  const context = await contextFor(client,input)
  if (input.step==='options') return context
  const spec = buildRestoreSpec(context.point,input.draft,context.options)
  if (input.step==='review') {
    const validationWarnings=input.draft.operation==='vm' && input.draft.mode==='new'
      ? await validateVmRestore(client,context.point.id,spec.body) : undefined
    return {...prepareReview(client,context,input.draft,spec),validationWarnings}
  }
  const workflow = verifyReview(client,context,input.draft,spec,input.ticket)
  const binding = {secret:client.scope,sourceKey:client.id,principalKey:client.historyScope}
  const receipt=await receipts.submit(binding,context.point.id,workflow,input.draft.operation,spec,async()=>{
    // A target may have been created during the review. Check again inside
    // the reservation so re-opening an accepted receipt never replays a write.
    if (input.draft.operation==='vm' && input.draft.mode==='new') {
      try { await validateVmRestore(client,context.point.id,spec.body) }
      catch (error) {
        throw new RecoveryError(error instanceof RecoveryError ? error.message :
          'Veeam could not recheck the VM destination. No restore was started.',409)
      }
    }
    try { return await acceptRestoreResponse(await submitAzureRecovery(client,spec)) }
    catch(error) {
      if(error instanceof RecoveryError || error instanceof AzureSourceError) throw error
      throw uncertain()
    }
  })
  const details=vmDetails(context,input.draft,spec)
  if (details) await rememberVmDetails(client,receipt.sessionId,details)
  const row=acceptedRecovery(context,input.draft,receipt,details)
  if (row) await rememberRecovery(client,row,true)
  return receipt
}

function fileSharePortal(session:Record<string,unknown>) {
  if (session.type!=='FileShareFileRestore') return
  const info = record(session.fileShareFileLevelRestoreJobInfo)
  if (info.isFlrSessionReady!==true) return
  try {
    const link = new URL(text(record(info.flrLink).url))
    if (link.protocol==='https:' && !link.username && !link.password) return link.href
  } catch { /* The helper appliance may still be starting. */ }
}

export async function getAzureRecoveryStatus(client:AzureClient, sessionId:string):Promise<RecoveryProgress> {
  if (!id.safeParse(sessionId).success) throw new RecoveryError('Select a recovery session.')
  const read=azureRead(client)
  const path='/api/v10/jobSessions/'+sessionId
  let session:Record<string,unknown>
  try {
    session=record(await read(path,{Expand:'RestoreParameters'}).catch(error=>{
      if (error instanceof AzureSourceError && [400,404,405,415,422,500,501].includes(error.status)) return read(path)
      throw error
    }))
  } catch(error) {
    if (error instanceof AzureSourceError && [404,410].includes(error.status)) {
      const saved=await archivedRecovery(client,sessionId)
      if (saved) return saved
    }
    throw error
  }
  if (text(session.id)!==sessionId || (session.type && !isAzureRecoveryType(text(session.type)))) {
    throw new RecoveryError('The recovery session was not found.',404)
  }
  const [entries,vmRestore]=await Promise.all([read(path+'/log').catch(()=>null),sessionVmDetails(client,session)])
  if (vmRestore) await observeVmRecovery(client,sessionId,vmRestore,['success','warning'].includes(azureStatus(session.status)))
  const log=record(entries)
  const fileSession=vmFileSession(session)
  const row=recoveryRow(session)
  if (row) {
    if (vmRestore) {
      row.resource ||= vmRestore.source.name || ''
      row.target ||= vmRestore.target.name
      row.pointTime ||= vmRestore.pointTime
      if (!row.regions.length && vmRestore.target.region) row.regions=[vmRestore.target.region]
    }
    await rememberRecovery(client,row)
  }
  return {sessionId, status:azureStatus(session.status), state:text(session.status),fileSession,vmRestore,
    operation:row?.operation,resource:row?.resource,
    started:instant(session.executionStartTime),ended:instant(session.executionStopTime),
    fileUrl:fileSharePortal(session),
    log:rows(!log.jobSessionId || log.jobSessionId===sessionId ? log.log : []).map(entry=>({
      at:instant(entry.logTime) || instant(entry.executionStartTime),
      message:session.type==='FileLevelRestore' ? text(entry.message).replace(/https?:\/\/\S+/gi,'[recovery link]') : text(entry.message),
      status:azureStatus(entry.status),
    }))}
}
