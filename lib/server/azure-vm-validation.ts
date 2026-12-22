// Open Backup UI v1.6.0
import { setTimeout as delay } from 'node:timers/promises'
import { VbrRecoveryError as RecoveryError } from '../recovery/error'
import { record, text } from '../vbazure/collect'
import { checkAzureVmPlacement, type AzureClient } from './vbazure'

// Native model-binding errors can echo the submitted body or Azure resource
// identifiers. Explain the affected field without forwarding arbitrary text.
function hint(issue:string) {
  if (/tenant/i.test(issue)) return 'Refresh the destination subscription and check its tenant and service account.'
  if (/subnet/i.test(issue)) return 'Select an existing subnet on the destination virtual network.'
  if (/security.?group/i.test(issue)) return 'Select a network security group in the target region.'
  if (/virtual.?network|vnet/i.test(issue)) return 'Check the virtual network in the target region.'
  if (/permission|service.?account|authoriz/i.test(issue)) return 'Check the operator and service account permissions.'
  if (/resource.?group/i.test(issue)) return 'Check the destination resource group and subscription.'
  if (/subscription/i.test(issue)) return 'Check access to the destination subscription.'
  if (/vm.?size|virtual machine size|sku/i.test(issue)) return 'Choose a VM size available in the target region.'
  if (/disk/i.test(issue)) return 'Check source disk access and whether the destination disk names are available.'
  if (/name|already exists|duplicate/i.test(issue)) return 'Choose an available VM name in the destination resource group.'
  if (/region|zone/i.test(issue)) return 'Check the selected region and availability zone.'
  if (/restore.?point|snapshot/i.test(issue)) return 'Check that the restore point is available to the selected account.'
}

export async function recoveryProblem(response:Response) {
  const body=record(await response.json().catch(()=>null))
  const fields=Object.keys(record(body.errors)).join(' ')
  const detail=hint(fields) || hint(text(body.title)+' '+text(body.detail)) ||
    (response.status===403 ? 'Check the operator and service account permissions.' :
    'Check the restore point, account and destination settings.')
  const trace=text(body.traceId)
  return detail+(/^[0-9a-f-]{32,64}$/i.test(trace) ? ' Veeam reference '+trace+'.' : '')
}

function explanation(item:Record<string,unknown>) {
  const id=text(item.messageId), message=text(item.message)
  if (/cpu quota/i.test(id)) {
    const counts=/maximum allowed:\s*(\d+),\s*current in use:\s*(\d+),\s*requested:\s*(\d+).*?up to:\s*(\d+)/i.exec(message)
    return counts ? 'Regional vCPU quota is '+counts[1]+'. Azure is using '+counts[2]+', the VM needs '+counts[3]+
      ' and workers may need up to '+counts[4]+' more. Check worker limits before restoring.' :
      'The VM and recovery workers may exceed the regional vCPU quota.'
  }
  if (/original public ip/i.test(id)) return 'The original public IP is unavailable. Check network access on the restored VM.'
  return hint(id+' '+message) || (/^[a-zA-Z][a-zA-Z .()-]{2,110}$/.test(id) ? id :
    'Veeam could not verify the destination. Check the recovery settings in the appliance.')
}

const incomplete=()=>new RecoveryError('Veeam did not complete the destination checks. Review the settings again. No restore was started.',502)
export async function validateVmRestore(client:AzureClient,point:string,body:Record<string,unknown>) {
  const target=record(body.toAlternative)
  if (!text(record(target.subscription).tenantId)) throw new RecoveryError('The selected subscription has no tenant ID. Refresh the destination account.',409)
  const response=await checkAzureVmPlacement(client,point,body)
  if (!response.ok) throw new RecoveryError('Veeam could not validate this destination. '+await recoveryProblem(response),response.status)
  let operation=record(await response.json().catch(()=>null))
  const id=text(operation.id)
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) throw incomplete()
  const timeout=AbortSignal.timeout(60_000)
  // The validation operation is separate from the restore job. A successful
  // operation may still report a blocking error in its result array.
  while (['Running','Pending','NotStarted','InProgress'].includes(text(operation.status))) {
    await delay(1000,undefined,{signal:timeout})
    const poll=await client.request('/api/v10/operations/'+id,{signal:timeout})
    if (!poll.ok) {await poll.body?.cancel();throw incomplete()}
    operation=record(await poll.json().catch(()=>null))
    if (operation.id!==id) throw incomplete()
  }
  if (operation.status!=='Success' || !Array.isArray(operation.result) || operation.error) throw incomplete()
  const warnings=new Set<string>()
  for (const value of operation.result) {
    const issue=record(value)
    // The appliance treats replacing an existing VM or managed disk as a
    // warning, even for alternate placement. This flow creates a separate VM.
    if (/will be overwritten|already exists|would overwrite/i.test(text(issue.messageId)+' '+text(issue.message))) {
      throw new RecoveryError('A VM or disk at this destination would be overwritten. Choose another VM name or resource group.',409)
    }
    if (issue.severity==='Error') throw new RecoveryError(explanation(issue),409)
    if (issue.severity!=='Warning') throw incomplete()
    warnings.add(explanation(issue))
  }
  return [...warnings]
}
