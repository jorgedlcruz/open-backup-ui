// Open Backup UI v1.5.0
import { readCloudRuns } from './cloud-runs'
import { pluginCards,readExtensions,readRegisteredServerTypes,type PluginAccess } from './extension-catalog'
import { z } from 'zod'
import { readVbrPulseInventory } from '../overview/inventory-cache'
import { backupSchema } from '../protected-data/model'
import { jobSchema } from '../operations/model'
import { readOperationsCollection } from '../operations/load'
import { TopologyRequestError } from '../topology/load'
import type { VbrReader, VbrRevision } from '../server/vbr-read'
import { catalogCards, managedServerTypes, type CatalogResult, type DirectoryEvidence } from './model'

type Domain = { domainControllers?: {fqdn:string;status:string}[] | null; childDomains?:Domain[] | null }
const domain:z.ZodType<Domain>=z.lazy(()=>z.object({
  domainControllers:z.array(z.object({fqdn:z.string().min(1),status:z.string()})).nullish(),
  childDomains:z.array(domain).nullish(),
}))
const forest=z.object({id:z.string().uuid(), domains:z.array(domain).nullish()})
const id=z.object({id:z.string().uuid()})
async function optional<T>(load:Promise<T>):Promise<T|null> {
  try {return await load} catch(error) {
    if (error instanceof TopologyRequestError && error.status===401 || error instanceof Error && ['AbortError','TimeoutError'].includes(error.name)) throw error
    return null
  }
}
export async function loadCatalog(raw:VbrReader, sourceName:string, scope:string, revision:VbrRevision, signal:AbortSignal, refresh:boolean, web?:PluginAccess):Promise<CatalogResult> {
  const read=(path:string)=>raw(path,revision)
  const asOf=Date.now()
  const configured=async(path:string)=>{
    const page=await optional(read(path+'?skip=0&limit=1').then(value=>z.object({data:z.array(id)}).parse(value)))
    return page ? page.data.length>0 : null
  }
  const [base,states,servers,groups,unstructured,entra,forests,extensions,summary,cloudRuns]=await Promise.all([
    readVbrPulseInventory(raw,sourceName,scope,signal,refresh),
    optional(readOperationsCollection(read,'/api/v1/jobs/states',jobSchema,5000,undefined,true)),
    optional(readOperationsCollection(read,'/api/v1/backupInfrastructure/managedServers',id.extend({type:z.string()}),5000,undefined,true)),
    optional(readOperationsCollection(read,'/api/v1/agents/protectionGroups',id.extend({type:z.string()}))).then(r=>r?.data.some(g=>!['ManuallyAdded','Unmanaged'].includes(g.type)) || (r?.complete?false:null)),configured('/api/v1/inventory/unstructuredDataServers'),configured('/api/v1/inventory/entraId/tenants'),
    revision==='1.3-rev3' ? optional(readOperationsCollection(read,'/api/v1/inventory/activeDirectory/forests/states',forest,5000,undefined,true)) : null,
    revision==='1.3-rev3' ? readExtensions(web) : [],
    revision==='1.3-rev3' && web ? optional(readRegisteredServerTypes(web.send)) : null,
    revision!=='1.3-rev3' ? new Map() : web ? optional(readCloudRuns(web.send,asOf)) : null,
  ])
  // Pulse's lightweight object scan omits backup metadata on a cold cache. Link backup-copy jobs by their actual backup IDs.
  const backups=base.data.length && !base.backups.complete && !base.backups.data.length
    ? await optional(readOperationsCollection(read,'/api/v1/backups',backupSchema,5000,undefined,true)) : base.backups
  const snapshot=backups ? {...base,backups} : base
  const directory:DirectoryEvidence={protectedCount:null,partial:!forests?.complete,jobIds:new Set()}
  let jobEvidenceComplete=!!states?.complete && (!base.data.length || !!backups?.complete)
  if(forests) {
    const controllers=new Set<string>()
    const domains=forests.data.flatMap(f=>f.domains || [])
    if(forests.data.some(f=>!f.domains?.length)) directory.partial=true
    while(domains.length) {
      const node=domains.pop()!
      for(const dc of node.domainControllers||[]) {
        if(dc.status==='Protected') controllers.add(dc.fqdn.toLowerCase())
        else if(dc.status!=='Unprotected') directory.partial=true
      }
      domains.push(...node.childDomains||[])
    }
    directory.protectedCount=directory.partial && !controllers.size ? null : controllers.size
    let next=0
    const batch=forests.data.slice(0,30)
    if(batch.length<forests.data.length) jobEvidenceComplete=false
    await Promise.all(Array.from({length:Math.min(batch.length,3)},async()=>{
      while(next<batch.length) {
        const f=batch[next++]
        const result=await optional(read('/api/v1/inventory/activeDirectory/forests/'+f.id+'/protectingJobs').then(v=>z.object({jobs:z.array(z.object({jobId:z.string().uuid()}))}).parse(v)))
        if (!result) jobEvidenceComplete=false
        else result.jobs.forEach(job=>directory.jobIds.add(job.jobId.toLowerCase()))
      }
    }))
  }
  function managed(type:'vmware'|'hyperv') {
    return servers?.data.some(s=>managedServerTypes[type].includes(s.type)) || (servers?.complete ? false : null)
  }
  const cards=catalogCards(snapshot,states?.data || [],{vmware:managed('vmware'),hyperv:managed('hyperv'),groups,unstructured,entra,
    directory:forests?.data.length ? true : forests?.complete ? false : null},directory).filter(c=>revision==='1.3-rev3'|| c.type!=='directory')
  // Public managedServers deliberately omits vendor-managed backup appliances. The same native summary drives VBR Inventory.
  const observed=summary ? summary.map(type=>({type})) : servers?.data || []
  const plugins=pluginCards(extensions,snapshot,states?.data || [],observed,!!summary,cloudRuns,asOf)
  const pluginsIncomplete=revision==='1.3-rev3' && !extensions
  const registrationTypes=cards.filter(card=>card.type!=='unstructured' || revision!=='1.3-rev0').map(card=>card.type)
  return {sourceName,fetchedAt:new Date().toISOString(),canRegister:revision==='1.3-rev3',registrationTypes,cards,plugins,pluginsIncomplete,consoleUrl:revision==='1.3-rev3' && web ? new URL('/inventory',web.origin).href : undefined,historyPartial:!jobEvidenceComplete,complete:!pluginsIncomplete && !plugins.some(p=>p.cloudHistoryUnavailable) && jobEvidenceComplete && cards.every(c=>!c.partial && c.configured!==null)}
}
