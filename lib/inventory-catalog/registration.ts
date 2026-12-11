// Open Backup UI v1.5.0
import { z } from 'zod'
import { supportsVbrRevision, type VbrRevision } from '../vbr/view-requirements'

export const registrationKinds = {
  openstack:['RedHatOpenStackServer'],virtuozzo:['VirtuozzoServer'],
  vmware:['ViHost','CloudDirectorHost','VcfAutomation'],
  hyperv:['HvServer','HvCluster','SCVMM'],
  groups:['IndividualComputers','ADObjects','CSVFile','PreInstalledAgents','AWSMachines','AzureMachines','Iris'],
  unstructured:['SMBShare','NFSShare','FileServer','NASFiler','S3Compatible','AmazonS3','AzureBlob','AzureDataLake'],
} as const
export type Family=keyof typeof registrationKinds
export type Kind=(typeof registrationKinds)[Family][number]
export function registrationMinimum(family: Family, kind: Kind): VbrRevision {
  if (kind === 'VcfAutomation' || family === 'openstack' || family === 'virtuozzo') return '1.3-rev3'
  if (kind === 'Iris' || kind === 'AzureDataLake') return '1.3-rev2'
  if (family === 'unstructured' || kind === 'AWSMachines' || kind === 'AzureMachines') return '1.3-rev1'
  return '1.3-rev0'
}
export function availableRegistrationKinds(family: Family, revision: VbrRevision): Kind[] {
  return registrationKinds[family].filter(kind => supportsVbrRevision(revision, registrationMinimum(family, kind)))
}
export const registrationLabels:Record<Kind,string>={
  RedHatOpenStackServer:'Red Hat OpenStack',VirtuozzoServer:'Virtuozzo Infrastructure',
  ViHost:'vCenter Server or ESXi host',CloudDirectorHost:'VMware Cloud Director',VcfAutomation:'VMware Cloud Foundation Automation',
  HvServer:'Standalone Hyper-V host',HvCluster:'Hyper-V cluster',SCVMM:'System Center Virtual Machine Manager',
  IndividualComputers:'Individual computers',ADObjects:'Active Directory objects',CSVFile:'Computers from a CSV file',PreInstalledAgents:'Computers with pre-installed agents',
  AWSMachines:'Amazon EC2 instances',AzureMachines:'Microsoft Azure virtual machines',Iris:'InterSystems IRIS servers',
  SMBShare:'SMB share',NFSShare:'NFS share',FileServer:'Managed file server',NASFiler:'NAS filer',
  S3Compatible:'S3-compatible storage',AmazonS3:'Amazon S3',AzureBlob:'Azure Blob Storage',AzureDataLake:'Azure Data Lake Storage',
}
export function isFamily(value:string):value is Family{return Object.hasOwn(registrationKinds,value)}
export const registrationPath: Record<Family,string>={
  openstack:'/api/v1/backupInfrastructure/managedServers',virtuozzo:'/api/v1/backupInfrastructure/managedServers',
  vmware:'/api/v1/backupInfrastructure/managedServers',hyperv:'/api/v1/backupInfrastructure/managedServers',
  groups:'/api/v1/agents/protectionGroups',unstructured:'/api/v1/inventory/unstructuredDataServers',
}
export type Option={id:string;name:string;type?:string|null}
export type RegistrationOptions={sourceKey:string;sourceName:string;kinds:Kind[];credentials:Option[];cloud:Option[];repositories:Option[];hosts:Option[]}
export function vmwareCredentialLabel(username:string,description?:string|null){
  const label=description?.trim()
  return label && label!==username ? username+' ('+label+')' : username
}
type FieldKind='text'|'credentials'|'cloud'|'repositories'|'hosts'|'port'|'id'|'region'|'items'|'adType'
type Field={key:string;label:string;kind:FieldKind;optional?:boolean}
const field=(key:string,label:string,kind:FieldKind='text',optional=false):Field=>({key,label,kind,optional})
const address=field('name','Server name or address'),name=field('name','Name'),desc=field('description','Description','text',true)
const creds=field('credentialsId','Saved credentials','credentials'),optionalCreds=field('credentialsId','Access credentials','credentials',true)
const port=field('port','Port','port',true),cert=field('certificateThumbprint','TLS certificate thumbprint','text',true)
const hosts=field('computers','Computer names, one per line','items')
const repo=field('cacheRepositoryId','Cache repository','repositories'),cloud=field('credentialsId','Cloud credentials','cloud')
const region=field('regionType','Region','region'),regionId=field('regionId','Region ID'),regionOptional=field('regionId','Region ID','text',true)
const servers=[address,desc,creds]
const director=[...servers,field('url','Service URL'),cert,field('viServerName','vCenter Server'),field('viCredentialsId','vCenter credentials','credentials'),field('viThumbprint','vCenter certificate thumbprint','text',true)]
const cloudGroup=[name,desc,region,regionId,field('machines','Instance or VM resource IDs, one per line','items')]
const formFields:Record<Kind,Field[]>={
  RedHatOpenStackServer:[...servers,field('thumbprints','Trusted certificate thumbprints, one per line','items',true)],
  VirtuozzoServer:[...servers,field('thumbprints','Trusted certificate thumbprints, one per line','items',true)],
  ViHost:[...servers,port,cert], CloudDirectorHost:director,VcfAutomation:director,
  HvServer:servers,HvCluster:servers,SCVMM:servers,
  IndividualComputers:[name,desc,hosts,creds],Iris:[name,desc,hosts,creds],PreInstalledAgents:[name,desc],
  CSVFile:[name,desc,field('path','CSV file path on the backup server'),creds,field('networkCredentialsId','CSV network credentials','credentials',true)],
  ADObjects:[name,desc,field('domainName','Domain name'),field('serverName','Domain controller'),field('domainId','Domain object GUID','id'),creds,
    field('objectName','AD object name'),field('objectId','AD object GUID','id'),field('dn','Distinguished name'),field('objectType','AD object type','adType')],
  AWSMachines:[...cloudGroup,cloud], AzureMachines:[...cloudGroup,field('subscriptionId','Subscription ID','id')],
  FileServer:[field('hostId','Managed file server','hosts'),repo],NASFiler:[field('storageHostId','Storage system ID','id'),optionalCreds,repo],
  SMBShare:[field('path','SMB share path'),optionalCreds,repo],NFSShare:[field('path','NFS export path'),repo],
  S3Compatible:[name,field('servicePoint','Service endpoint'),cloud,regionOptional,repo],AmazonS3:[name,cloud,region,regionOptional,repo],
  AzureBlob:[name,cloud,region,repo],AzureDataLake:[name,cloud,region,repo],
}
export function registrationFields(kind:Kind) {return formFields[kind]}
export const regions=['Global','China','Government']
export const adTypes=['Computer','Cluster','OrganizationUnit','Container','Group','Domain']
export const formEnvelope=z.object({sourceKey:z.string().min(1).max(256),family:z.enum(['vmware','hyperv','groups','unstructured','openstack','virtuozzo']),
  kind:z.string().max(60),values:z.record(z.string().max(40),z.string().max(32768))}).strict()
const uuid=z.string().uuid()
const vmwareHost=z.string().trim().max(253).pipe(z.union([
  z.ipv4(),z.ipv6(),z.string().regex(/^(?![\d.]+$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i),
]))
const vmwareThumbprint=z.string().trim().regex(/^(?:[0-9a-f]{2}:?)*[0-9a-f]{2}$/i)
  .transform(value=>value.replace(/:/g,'').toUpperCase())
  .refine(value=>[40,64,96,128].includes(value.length))
export const vmwareCertificateRequest=z.object({
  sourceKey:z.string().min(1).max(256),name:vmwareHost,credentialsId:uuid,
  port:z.string().trim().regex(/^\d*$/).transform(value=>value?Number(value):443)
    .pipe(z.number().int().min(1).max(65535)).default(443),
}).strict()
export const vmwareCertificateResponse=z.object({certificate:z.object({
  thumbprint:vmwareThumbprint,subject:z.string(),issuedBy:z.string(),validFrom:z.string(),validBy:z.string(),isTrusted:z.boolean(),
})})
export type VmwareRegistrationCertificate=z.infer<typeof vmwareCertificateResponse>['certificate']
// Translate known VBR failures without exposing the upstream diagnostic or credential details.
export function vmwareConnectionError(body:unknown) {
  const parsed=z.object({message:z.string()}).safeParse(body)
  const message=parsed.success?parsed.data.message:''
  if(/already (?:exists|added|registered|managed)|already (?:been |is )?managed|already been added/i.test(message))return 'This VMware server is already in VBR inventory.'
  if(/thumbprint|certificate/i.test(message))return 'VBR could not verify the VMware certificate. Review the server certificate again.'
  if(/log\s?in|logon|authentication|incorrect user|invalid user|credential|permission/i.test(message))return 'VBR could not authenticate to the VMware server. Check the selected account and its permissions.'
  if(/connection refused|could not connect|could not resolve|timed? ?out|unreachable|no such host/i.test(message))return 'VBR could not reach the VMware server. Check the address and port.'
  return null
}
export function validateRegistration(family:Family,type:string,values:Record<string,string>):type is Kind {
  if(!(registrationKinds[family] as readonly string[]).includes(type))return false
  const fields=registrationFields(type as Kind)
  if(Object.keys(values).some(key=>!fields.some(f=>f.key===key)))return false
  return fields.every(f=>{
    const value=values[f.key]?.trim()
    if(!value)return !!f.optional
    if(type==='ViHost' && f.key==='name')return vmwareHost.safeParse(value).success
    if(type==='ViHost' && f.key==='certificateThumbprint')return vmwareThumbprint.safeParse(value).success
    if(['credentials','cloud','repositories','hosts','id'].includes(f.kind))return uuid.safeParse(value).success
    if(f.kind==='port')return /^\d+$/.test(value) && Number(value)>=1 && Number(value)<=65535
    if(f.kind==='region')return regions.includes(value)
    if(f.kind==='adType')return adTypes.includes(value)
    if(f.key==='certificateThumbprint'||f.key==='viThumbprint')return /^(?:[0-9a-f]{2}:?){19,63}[0-9a-f]{2}$/i.test(value)
    if(f.key==='thumbprints')return lines(value).every(x=>/^(?:[0-9a-f]{2}:?){19,63}[0-9a-f]{2}$/i.test(x))
    if(f.kind==='items')return value.split(/\r?\n/).length<=250 && value.split(/\r?\n/).every(x=>x.trim().length<=512)
    return value.length<=2048 && !/[\u0000-\u001f]/.test(value)
  })
}
const lines=(v:string)=>[...new Set(v.split(/\r?\n/).map(l=>l.trim()).filter(Boolean))]
export function registrationPayload(family:Family,type:Kind,input:Record<string,string>,revision:VbrRevision = '1.3-rev3') {
  const v=Object.fromEntries(Object.entries(input).map(([k,x])=>[k,x.trim()]))
  const base={type,name:v.name,description:v.description||''}
  const credentials={credentialsId:v.credentialsId},optionalAccess={accessCredentialsRequired:!!v.credentialsId,...(v.credentialsId?{accessCredentialsId:v.credentialsId}:{})}
  if(family==='openstack'||family==='virtuozzo')return {...base,...credentials,...(v.thumbprints ? {certificateThumbprints:lines(v.thumbprints)} : {})}
  if(type==='ViHost')return {...base,...credentials,port:Number(v.port||443),certificateThumbprint:vmwareThumbprint.parse(v.certificateThumbprint)}
  if(family==='vmware')return {...base,...credentials,...(v.port?{port:Number(v.port)}:{}),...(v.certificateThumbprint?{certificateThumbprint:v.certificateThumbprint}:{}),
    url:v.url,viServers:[{viServerName:v.viServerName,viCredentialsId:v.viCredentialsId,...(v.viThumbprint?{certificateThumbprint:v.viThumbprint}:{})}]}
  if(family==='hyperv')return {...base,...(type==='HvServer' || revision==='1.3-rev3' ? {credentialsStorageType:'Permanent'} : {}),...credentials}
  if(family==='groups'){
    if(type==='PreInstalledAgents')return base
    if(type==='CSVFile')return {...base,file:{path:v.path,...(v.networkCredentialsId?{networkCredentialsId:v.networkCredentialsId}:{})},credentials:{masterCredentialsId:v.credentialsId,useCustomCredentials:false}}
    if(type==='ADObjects')return {...base,activeDirectory:{domainControllerSettings:{id:v.domainId,name:v.domainName,serverName:v.serverName,...credentials},
      objects:[{id:v.objectId,fullName:v.objectName,domainId:v.domainId,distinguishedName:v.dn,type:v.objectType}]},
      credentials:{...(supportsVbrRevision(revision,'1.3-rev2') ? {masterConnectionType:'PermanentCredentials'} : {}),masterCredentialsId:v.credentialsId,useCustomCredentials:false}}
    if(type==='AWSMachines'||type==='AzureMachines')return {...base,type:'CloudMachines',cloudAccount:{accountType:type==='AWSMachines'?'AWS':'Azure',regionType:v.regionType,regionId:v.regionId,
      ...(type==='AWSMachines'?credentials:{subscriptionId:v.subscriptionId})},cloudMachines:lines(v.machines).map(objectId=>({type:'Machine',objectId}))}
    return {...base,[type==='Iris'?'servers':'computers']:lines(v.computers).map(hostName=>({hostName,connectionType:'PermanentCredentials',...credentials}))}
  }
  const cache={cacheRepositoryId:v.cacheRepositoryId}
  const processing={...cache,backupProxies:{autoSelectEnabled:true}}
  if(type==='FileServer')return {type,hostId:v.hostId,processing:cache}
  if(type==='NASFiler')return {type,storageHostId:v.storageHostId,...optionalAccess,processing:revision==='1.3-rev1' ? processing : cache}
  if(type==='NFSShare'||type==='SMBShare')return {type,path:v.path,...(type==='SMBShare'?optionalAccess:{}),processing}
  const account={friendlyName:v.name,...credentials}
  if(type==='AzureDataLake'||type==='AzureBlob')return {type,...account,regionType:v.regionType,processing}
  return {type,account:{...account,...(type==='S3Compatible'?{servicePoint:v.servicePoint}:{regionType:v.regionType}),...(v.regionId?{regionId:v.regionId}:{})},processing}
}
