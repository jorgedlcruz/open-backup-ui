// Open Backup UI v1.4.0
import { z } from 'zod'

export const forestBase = '/api/v1/inventory/activeDirectory'
const uuid = z.string().uuid()
const fqdn = z.string().max(253).regex(/^(?![0-9.]+$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i)
const short = z.string().max(1024)
const mapping = z.object({ machine: z.object({ platform:short }).passthrough(), type:z.enum(['Auto','Manual']).optional() })
const dc = z.object({ dcObjectGuid:uuid, fqdn, domainName:fqdn, site:short.nullish(), biosUuid:short.nullish(), mapping:mapping.nullish() })
export const discovery = z.object({ rootDomainFqdn:fqdn, rootDomainAdId:uuid, domainControllers:z.array(dc).max(4096) })
export type Discovery = z.infer<typeof discovery>
export const credential = z.object({ id:uuid, username:z.string(), type:z.string() })
export const certificate = z.object({ fingerprint:short.optional(), certificate:z.object({
  thumbprint:z.string().min(1), subject:z.string(), issuedBy:z.string(), validBy:z.string(), isTrusted:z.boolean()
}) })
const controller = z.object({ fqdn:z.string(), status:z.string() })
type Domain = {dnsRoot:string; status:string; domainControllers?:z.infer<typeof controller>[] | null; childDomains?:Domain[] | null}
const domain:z.ZodType<Domain> = z.lazy(()=>z.object({dnsRoot:z.string(),status:z.string(),domainControllers:z.array(controller).nullish(),childDomains:z.array(domain).nullish()}))
export const forest = z.object({ id:uuid, rootDomainFqdn:z.string(), connectionStatus:z.string(), slaMode:z.string().nullish(),
  slaMonitoring:z.object({mode:z.string()}).nullish(), lastRescanTime:z.string().nullish(), nextRescanTime:z.string().nullish(), domains:z.array(domain).nullish() })
export function describeForest(row:z.infer<typeof forest>) {
  const controllers = new Map<string,{fqdn:string;status:string;domain:string}>()
  function visit(item:Domain) {
    for(const machine of item.domainControllers ?? []) controllers.set(machine.fqdn.toLowerCase(), {...machine,domain:item.dnsRoot})
    item.childDomains?.forEach(visit)
  }
  row.domains?.forEach(visit)
  return {id:row.id, name:row.rootDomainFqdn, connection:row.connectionStatus, mode:row.slaMode || row.slaMonitoring?.mode,
    lastScan:row.lastRescanTime, nextScan:row.nextRescanTime, controllers:[...controllers.values()], topologyKnown: Array.isArray(row.domains)}
}
export type Forest = ReturnType<typeof describeForest>
export const jobs = z.object({jobs:z.array(z.object({jobId:uuid,jobName:z.string()}))})
export type ForestJob = z.infer<typeof jobs>['jobs'][number]
export const jobChoice = z.object({id:uuid,name:z.string(),type:z.string()})
export const catchAllPlatform:Record<string,'VSphere'|'HyperV'|'Agent'> = {VSphereBackup:'VSphere',HyperVBackup:'HyperV',WindowsAgentBackup:'Agent'}
const tier = z.number().int().min(0).max(9999)
export const settings = z.object({
  description:z.string().max(1024), mode:z.enum(['Passive','Active']),
  frequency:z.number().int().min(1).max(9999), unit:z.enum(['Hours','Days','Weeks','Minutes']),
  retention:z.object({daily:tier,weekly:tier,monthly:tier,yearly:tier}), requireAll:z.boolean(),
  catchAll:z.array(z.object({jobId:uuid,platform:z.enum(['VSphere','HyperV','Agent'])})).max(256),
  installAgents:z.boolean(), installCredentials:uuid.optional(), daily:z.boolean(), localTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), rescan:z.boolean()
}).superRefine((value,ctx)=>{
  if(value.mode==='Active' && !value.catchAll.length) ctx.addIssue({code:'custom',message:'Select a catch-all backup job.'})
  if(value.mode==='Active' && value.installAgents && (!value.installCredentials || !value.catchAll.some(job=>job.platform==='Agent'))) ctx.addIssue({code:'custom',message:'Select an agent backup job and installation account.'})
})
export type Settings = z.infer<typeof settings>
const bound = {sourceKey:z.string().regex(/^[a-f0-9]{64}$/)}
const connect = {credentialsId:uuid,serverName:fqdn}
export const command = z.discriminatedUnion('action',[
  z.object({...bound,...connect,action:z.literal('certificate')}),
  z.object({...bound,...connect,action:z.literal('discover'),thumbprint:z.string().regex(/^[a-f0-9: ]{40,128}$/i)}),
  z.object({...bound,action:z.literal('jobs'),domainControllers:z.array(dc).min(1).max(4096)}),
  z.object({...bound,action:z.literal('register'),credentialsId:uuid,discovery,settings,confirmed:z.literal(true)})
])
export function forestPayload(credentialsId:string, found:Discovery, s:Settings) {
  const retain=Object.fromEntries(Object.entries(s.retention).map(([period,n])=>[period,n?{isEnabled:true,backups:n}:{isEnabled:false}]))
  return {...found,credentialsId,description:s.description,slaMonitoring:{mode:s.mode},slaRequirements:{
    frequency:{isEnabled:true,interval:s.frequency,unit:s.unit},retention:{isEnabled:Object.values(s.retention).some(Boolean),...retain},requireAllDomainControllers:s.requireAll
  },...(s.mode==='Active'?{catchAllJobs:{jobs:s.catchAll,agentDeployment:{autoInstall:s.installAgents,...(s.installAgents?{credentialsId:s.installCredentials}:{})}}}:{}),
  schedule:s.daily?{runAutomatically:true,daily:{isEnabled:true,localTime:s.localTime+':00',dailyKind:'Everyday'}}:{runAutomatically:false}}
}
