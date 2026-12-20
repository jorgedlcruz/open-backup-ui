// Open Backup UI v1.6.0
import { createHmac, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { azureStatus, instant, record, text } from '../vbazure/collect'
import type { RestoreContext, VmPlacement, VmRecoveryDetails } from '../vbazure/recovery'
import type { AzureRestoreDraft, AzureRestoreSpec } from '../vbazure/restore-spec'
import type { AzureClient } from './vbazure'
import { replaceFile } from './atomic-file'

const directory=path.join(process.cwd(),'data','azure-recovery','vm-details')
const sessionId=/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
const label=z.string().trim().min(1).max(512).refine(value=>!/:\/\/|[\r\n]/.test(value)).optional()
const observation=z.object({at:z.iso.datetime(),via:z.enum(['Azure','Azure portal','Veeam'])})
const addresses=observation.extend({value:z.array(z.union([z.ipv4(),z.ipv6()])).max(64)}).optional()
const runtime=z.object({
  powerState:observation.extend({via:z.enum(['Azure','Azure portal']),value:z.string().regex(/^[a-zA-Z ()-]{1,50}$/)}).optional(),
  publicIps:addresses,privateIps:addresses,
}).optional()
const placement=z.object({
  name:label, region:label, size:label, subscription:label, resourceGroup:label,
  subscriptionId:label,runtime,
  network:label, subnet:label, securityGroup:label, zone:label,
})
// Persist display fields only. The recovery payload, identity, credentials and
// operator's free-form reason are never needed to render the saved comparison.
const display=z.object({
  source:placement, target:placement, mode:z.enum(['original','new']).optional(),
  pointTime:z.iso.datetime().optional(), pointSizeBytes:z.number().finite().nonnegative().optional(),
  diskSizeInGb:z.number().finite().nonnegative().optional(),
  pointKind:label, startVmAfterRestore:z.boolean().optional(), diskCount:z.number().int().positive().optional(),
})

function name(value:unknown) {
  return text(record(value).name) || text(value) || undefined
}

function location(row:Record<string,unknown>):VmPlacement {
  return {
    name:name(row.name), region:name(row.region), size:name(row.vmSizeName) || name(row.size),
    subscription:name(row.subscription), subscriptionId:name(record(row.subscription).id), resourceGroup:name(row.resourceGroup),
    network:name(row.virtualNetwork) || name(row.virtualNetworkName),
    subnet:name(row.subnet) || name(row.virtualNetworkSubnetName),
    securityGroup:name(row.networkSecurityGroup) || name(row.networkSecurityGroupName), zone:name(row.availabilityZone),
  }
}

export function vmDetails(context:RestoreContext,draft:AzureRestoreDraft,spec:AzureRestoreSpec):VmRecoveryDetails|undefined {
  if (draft.operation!=='vm' || draft.mode==='download') return
  const {object,options,point}=context
  const vm=options.snapshot
  const source=location(record(vm))
  source.name ||= name(object.name)
  source.region ||= name(point.region) || name(object.region)
  source.subscription ||= name(object.subscription)
  source.resourceGroup ||= name(object.resourceGroup)
  const target=draft.mode==='new' ? location(record(spec.body.toAlternative)) : {
    ...source, name:object.name || source.name, region:object.region || source.region,
    subscription:object.subscription || source.subscription, resourceGroup:object.resourceGroup || source.resourceGroup,
  }
  source.runtime=object.runtime
  return {
    source,target,mode:draft.mode,pointTime:point.at,pointSizeBytes:point.sizeBytes,pointKind:point.kind,
    diskSizeInGb:vm?.diskSizeInGb,
    startVmAfterRestore:spec.body.startVmAfterRestore===true,
    diskCount:options.disks?.length || (vm?.osDisk ? 1+(vm.dataDisks?.length ?? 0) : undefined),
  }
}

function filename(client:AzureClient,id:string) {
  const key=createHmac('sha256',client.historyScope).update(JSON.stringify([client.id,id.toLowerCase()])).digest('hex')
  return path.join(directory,key+'.json')
}

export async function rememberVmDetails(client:AzureClient,id:string,details:VmRecoveryDetails) {
  if (!sessionId.test(id)) return
  const temp=path.join(directory,randomUUID()+'.tmp')
  try {
    const data=display.parse(details)
    await fs.mkdir(directory,{recursive:true,mode:0o700})
    await fs.writeFile(temp,JSON.stringify(data),{flag:'wx',mode:0o600})
    await replaceFile(temp,filename(client,id))
  } catch {
    // A missing comparison must never turn an accepted restore into a failed submission.
    await fs.unlink(temp).catch(()=>{})
  }
}

async function restoredTarget(client:AzureClient,id:string) {
  // Other consoles can restore several VMs together. Do not attribute a
  // single target to the entire session unless exactly one item is reported.
  const response=await client.request('/api/v10/jobSessions/'+id+'/restoredItems?Offset=0&Limit=2',
    {signal:AbortSignal.timeout(4000)})
  if (!response.ok) {await response.body?.cancel();return}
  const page=record(await response.json())
  if ((page.offset!=null && page.offset!==0) || (page.totalCount!=null && page.totalCount!==1) ||
      !Array.isArray(page.results) || page.results.length!==1 || (page.totalCount==null && page.limit===1)) return
  const item=record(page.results[0])
  return {name:name(item.name),region:name(item.regionName),resourceGroup:name(item.resourceGroupName)}
}

export async function sessionVmDetails(client:AzureClient,session:Record<string,unknown>):Promise<VmRecoveryDetails|undefined> {
  const id=text(session.id)
  if (session.type!=='RestoreVms' || !sessionId.test(id)) return
  try {
    return display.parse(JSON.parse(await fs.readFile(filename(client,id),'utf8')))
  } catch { /* Older or externally started sessions can still have appliance metadata. */ }
  const embedded=record(session._embeddedResources)
  const info=record(embedded.vmRestoreParameters ?? embedded.restoreParameters ?? session.restoreSessionParameters ?? session.restoreJobInfo)
  const config=record(info.configParameters)
  let target=location(record(config.virtualMachine))
  if (!target.name && (instant(session.executionStopTime) || ['success','warning','failed'].includes(azureStatus(session.status)))) {
    const item=await restoredTarget(client,id).catch(()=>undefined)
    if (item) target={...target,name:item.name,region:item.region || target.region,resourceGroup:item.resourceGroup || target.resourceGroup}
  }
  const details=display.safeParse({
    source:{name:name(info.sourceVmName)}, target, pointTime:instant(info.restorePointCreatedDateUtc),
    diskCount:Array.isArray(config.disks) ? config.disks.length || undefined : undefined,
  })
  if (details.success && details.data.source.name && details.data.target.name && session._embeddedResources) {
    await rememberVmDetails(client,id,details.data)
  }
  return details.success ? details.data : {source:{},target:{}}
}
