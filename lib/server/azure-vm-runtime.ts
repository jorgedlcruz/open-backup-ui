// Open Backup UI v1.6.0
import { isIP } from 'node:net'
import { readAzurePages, text } from '../vbazure/collect'
import type { VmPlacement, VmRuntime, VmRecoveryDetails } from '../vbazure/recovery'
import type { AzureClient } from './vbazure'
import { readAzureVmRuntime } from './azure-vm-arm'
import { rememberVmDetails } from './azure-vm-details'
import { checkSelection, discoverAccess, readReader } from './azure-access'

const equal=(a:unknown,b:unknown)=>!!text(a) && text(a).toLowerCase()===text(b).toLowerCase()
const region=(s:unknown)=>text(s).replace(/\s/g,'').toLowerCase()

// Never resolve a VM by name alone. Restores can reuse a name in another
// subscription, and older session records have only a subscription label.
async function resolveVm(client:AzureClient,vm:VmPlacement,signal:AbortSignal) {
  if (!vm.name || !vm.resourceGroup || !(vm.subscriptionId || vm.subscription)) return
  const page=await readAzurePages(async(path,query)=>{
    const params=new URLSearchParams()
    for (const [key,value] of Object.entries(query || {})) params.set(key,String(value))
    const response=await client.request(path+'?'+params,{signal})
    if (!response.ok) {await response.body?.cancel();return}
    return response.json()
  },'/virtualMachines',{SearchPattern:vm.name,ExistsState:'OnlyExists'})
  if (!page.complete) return
  const matches=page.items.filter(row=>row.isDeleted===false && equal(vm.name,row.name) &&
    equal(vm.resourceGroup,row.resourceGroupName) && (vm.subscriptionId ? equal(vm.subscriptionId,row.subscriptionId) :
      equal(vm.subscription,row.subscriptionName) || equal(vm.subscription,row.subscriptionId)) &&
    (!vm.region || [region(row.regionName),region(row.regionDisplayName)].includes(region(vm.region))))
  if (matches.length!==1) return
  const row=matches[0]
  const expected='/subscriptions/'+text(row.subscriptionId)+'/resourceGroups/'+vm.resourceGroup+
    '/providers/Microsoft.Compute/virtualMachines/'+vm.name
  if (!text(row.subscriptionId) || !equal(row.azureId,expected)) return
  return row
}

// Veeam may omit a public IP even for a VM with an associated static address.
// Only a complete Azure NIC read can positively establish an empty list.
async function verifiedReader(client:AzureClient) {
  const reader=await readReader(client)
  if (reader) {
    const signal=AbortSignal.timeout(4000)
    const selected=await discoverAccess({...client,request:(path,options)=>client.request(path,{...options,signal})},false)
    checkSelection(selected,reader)
  }
  return reader
}

export async function vmRuntime(client:AzureClient,vm:VmPlacement,inventoryOnly=false,
  getReader=()=>verifiedReader(client)):Promise<VmRuntime|undefined> {
  const signal=AbortSignal.timeout(inventoryOnly ? 2500 : 7500)
  const row=await resolveVm(client,vm,signal).catch(()=>undefined)
  if (!row) return vm.runtime
  const arm=inventoryOnly ? undefined : await getReader().then(reader=>readAzureVmRuntime(client.id,{
    azureId:text(row.azureId),tenantId:text(row.tenantId),subscriptionId:text(row.subscriptionId),
    azureEnvironment:text(row.azureEnvironment),
  },signal,reader)).catch(()=>undefined)
  const observed:VmRuntime={...vm.runtime}
  const at=new Date().toISOString()
  if (arm?.powerState) observed.powerState={at,via:'Azure',value:arm.powerState}
  for (const key of ['publicIps','privateIps'] as const) {
    const ips=arm?.[key]
    const reported=text(key==='publicIps'?row.publicIP:row.privateIP)
    if (ips) observed[key]={at,via:'Azure',value:ips}
    else if (isIP(reported) && !observed[key]?.value.includes(reported)) {
      observed[key]={at,via:'Veeam',value:[reported]}
    }
  }
  return Object.keys(observed).length ? observed : undefined
}

export async function observeVmRecovery(client:AzureClient,id:string,details:VmRecoveryDetails,finished:boolean) {
  const {source,target}=details
  let access:ReturnType<typeof verifiedReader>|undefined
  const getReader=()=>access ??= verifiedReader(client)
  const [from,to]=await Promise.all([
    vmRuntime(client,source,!finished,getReader),
    // Until the restore completes a matching VM might be a pre-existing resource.
    finished ? vmRuntime(client,target,false,getReader) : target.runtime,
  ])
  if (JSON.stringify(from)===JSON.stringify(source.runtime) && JSON.stringify(to)===JSON.stringify(target.runtime)) return
  source.runtime=from
  target.runtime=to
  await rememberVmDetails(client,id,details)
}
