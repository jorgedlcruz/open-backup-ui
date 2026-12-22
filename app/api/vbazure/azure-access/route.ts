// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { azureClient, AzureSourceError, type AzureClient } from '@/lib/server/vbazure'
import { AccessError, checkSelection, discoverAccess, readerSchema, readReader, storeReader, type AzureReader } from '@/lib/server/azure-access'
import { ArmError, readAzureVmRuntime } from '@/lib/server/azure-vm-arm'
import { clearBilling, verifyBilling } from '@/lib/server/azure-billing'
import { applicationOrigin, isSameApplicationOrigin } from '@/lib/server/request-origin'
import { rows, text } from '@/lib/vbazure/collect'

export const dynamic='force-dynamic'
const action=z.discriminatedUnion('action',[
  z.object({source:z.string(),action:z.literal('save'),reader:readerSchema}).strict(),
  z.object({source:z.string(),action:z.literal('remove')}).strict(),
  z.object({source:z.string(),action:z.literal('check')}).strict(),
])
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
function failure(error:unknown) {
  if(error instanceof AzureSourceError || error instanceof AccessError) return json({error:error.message},error.status)
  return json({error:error instanceof ArmError ? error.message : 'Could not verify Azure access. Check permissions, subscription and network connectivity.'},502)
}
function secure(request:NextRequest) {
  const url=new URL(applicationOrigin(request))
  return url.protocol==='https:' || ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
}

export async function GET(request:NextRequest) {
  try { return json(await discoverAccess(await azureClient(),secure(request))) }
  catch(error) {return failure(error)}
}

async function sampleVm(client:AzureClient,reader:AzureReader) {
  const signal=AbortSignal.timeout(10_000)
  let sample:Awaited<ReturnType<typeof readAzureVmRuntime>>
  for(const scope of reader.scopes) {
    if(signal.aborted) break
    const res=await client.request('/virtualMachines?ExistsState=OnlyExists&Limit=50&SubscriptionId='+scope.subscriptionId,{signal})
    if (!res.ok) {await res.body?.cancel();continue}
    // A valid reader can see only some resource groups. Sample distinct groups
    // first, without requiring permission to list the whole subscription in ARM.
    const vms=rows((await res.json()).results).filter(vm=>vm.isDeleted===false &&
      text(vm.subscriptionId).toLowerCase()===scope.subscriptionId)
    const groups=new Map<string,typeof vms[number]>()
    for(const vm of vms) if(!groups.has(text(vm.resourceGroupName))) groups.set(text(vm.resourceGroupName),vm)
    for(const vm of [...new Set([...groups.values(),...vms])].slice(0,8)) {
      if(signal.aborted) return sample
      const result=await readAzureVmRuntime(client.id,{tenantId:text(vm.tenantId),subscriptionId:text(vm.subscriptionId),
        azureEnvironment:text(vm.azureEnvironment),azureId:text(vm.azureId)},signal,reader)
      if(result?.powerState && result.privateIps && result.publicIps) return result
      if(result?.powerState) sample=result
    }
    if(sample) return sample
  }
}

export async function POST(request:NextRequest) {
  try {
    if (!request.headers.get('origin') || !isSameApplicationOrigin(request)) throw new AccessError('Open Settings on this server to manage Azure access.',403)
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||'')) throw new AccessError('Send a JSON request.',415)
    const input=action.safeParse(await request.json().catch(()=>null))
    if (!input.success) throw new AccessError('Check the application, secret and selected subscriptions. Enter unique resource group names.')
    const data=input.data
    const client=await azureClient()
    if (data.source!==client.id) throw new AccessError('Reload the selected appliance before making changes.',409)
    if (data.action==='remove') {
      await storeReader(client)
      clearBilling(client)
      return json({removed:true})
    }
    if (data.action==='save' && !secure(request)) throw new AccessError('Use HTTPS or localhost to submit the client secret.',403)
    const reader=data.action==='save'?data.reader:await readReader(client)
    if (!reader) throw new AccessError('Configure Azure access first.')
    const info=await discoverAccess(client,secure(request))
    checkSelection(info,reader)
    const spend=await verifyBilling(client,reader)
    const vm=await sampleVm(client,reader).catch(()=>undefined)
    if (!reader.costs && !vm?.powerState) throw new AccessError('Sign-in succeeded but VM access could not be verified. Check Reader permissions and the VM inventory.',403)
    if ((await azureClient()).scope!==client.scope) throw new AccessError('The Azure connection changed during the check.',409)
    if (data.action==='save') await storeReader(client,reader)
    return json({costs:spend.length,hasRows:spend.some(s=>s.days.length>0),vm:!!vm?.powerState,
      network:!!(vm?.privateIps && vm.publicIps)})
  } catch(error) {return failure(error)}
}
