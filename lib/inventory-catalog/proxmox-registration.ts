// Open Backup UI v1.5.0
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { VbrRecoveryError } from '../recovery/error'
import type { ProxmoxService } from '../server/vbr-proxmox-service'

const text = z.string().trim().min(1).max(512).regex(/^[^\x00-\x1f\x7f]+$/)
const host = z.union([z.ipv4(), z.string().max(253).regex(/^(?![\d.]+$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i)])
const sourceKey = z.string().min(1).max(256), reviewId = z.string().uuid()
const target = z.object({action:z.literal('checkSsh'), sourceKey, host, port:z.number().int().min(1).max(65535),
  credentialsId:z.string().uuid(), description:z.string().trim().max(2048).optional()}).strict()
const actionBase = {sourceKey,reviewId}
export const proxmoxRequest = z.discriminatedUnion('action', [
  target, z.object({action:z.literal('discover'),...actionBase}).strict(),
  z.object({action:z.literal('storage'),...actionBase,node:text}).strict(),
  z.object({action:z.literal('register'),...actionBase,storageByNode:z.record(text,text).optional(),acceptNodeWarnings:z.boolean().optional()}).strict(),
])
type Target = z.infer<typeof target>
const sslInfo = z.object({thumbprint:z.string().nullish()}).nullish()
const validation = z.object({errorType:z.enum(['None','Certificate','Other','ExperimentalVersion']), certificateInfo:sslInfo})
const sshValidation = validation.extend({certificateBase64:z.string().max(32768).nullish(),
  sshKeyType:z.string().nullish(), sshKeySize:z.number().nullish()})
const discovery = z.object({nodes:z.array(z.object({name:text, ipOrDnsName:host, connectionValidationResult:validation})).min(1).max(256)})
const storageList = z.object({results:z.array(z.object({id:text,name:text})).max(4096)})
type Node = {name:string;host:string;trusted:boolean;thumbprint:string|null;issue?:'unavailable'|'experimental'}
type Review = {expires:number;scope:string;serviceId:string; target:Target; ssh:string; rootWithSudo?:boolean; entryThumbprint?:string; nodes?:Node[]; storages:Map<string,Set<string>>}
const reviews = new Map<string,Review>()
const reject = (message:string,status=409) => new VbrRecoveryError(message,status)
const unavailable = 'The Proxmox VE plug-in response could not be verified.'
function remember(review:Review) {
  if (reviews.size>=128) reviews.delete(reviews.keys().next().value!)
  const id=randomUUID()
  reviews.set(id,review)
  return id
}
function connection(target:Target,ssh?:string) {
  return {ipOrDnsName:target.host, port:target.port, credentialsTag:target.credentialsId, ...(ssh?{sshKeyFingerprint:ssh}:{})}
}
async function verifyNodes(service:ProxmoxService, review:Review):Promise<Node[]> {
  const result = discovery.safeParse(await service.post('nodes',{...connection(review.target,review.ssh),certificateThumbprint:null},{rootWithSudo:review.rootWithSudo}))
  if (!result.success) throw reject(unavailable,502)
  const names = new Set<string>(), hosts = new Set<string>()
  const nodes=result.data.nodes.map(({name,ipOrDnsName,connectionValidationResult:check}):Node=>{
    const thumbprint = check.certificateInfo?.thumbprint || null
    if (names.has(name.toLowerCase()) || hosts.has(ipOrDnsName.toLowerCase())) throw reject(unavailable,502)
    names.add(name.toLowerCase())
    hosts.add(ipOrDnsName.toLowerCase())
    if (check.errorType==='Certificate' && !thumbprint)
      throw reject('VBR did not return the certificate thumbprint for a cluster node. Check the node connection and retry.')
    const node={name,host:ipOrDnsName,trusted:check.errorType==='None',thumbprint}
    if (check.errorType==='Other') return {...node,issue:'unavailable'}
    if (check.errorType==='ExperimentalVersion') return {...node,issue:'experimental'}
    return node
  })
  if (nodes.every(node=>node.issue==='unavailable')) throw reject('VBR could not connect to any cluster node. Check the SSH account and node connectivity.')
  return nodes
}
function sameNodes(current:Node[],reviewed:Node[]) {
  if (current.length !== reviewed.length) return false
  const byName = new Map(reviewed.map(node => [node.name,node]))
  return current.every(node => {
    const old=byName.get(node.name)
    return old?.host===node.host && old.trusted===node.trusted && old.thumbprint===node.thumbprint && old.issue===node.issue
  })
}
export async function runProxmoxRegistration(input:z.infer<typeof proxmoxRequest>, scope:string, service:ProxmoxService,
  findCredential:(id:string)=>Promise<{rootWithSudo?:boolean}|undefined>, now=Date.now()) {
  for (const [id,review] of reviews) if (review.expires<=now) reviews.delete(id)
  if (input.action==='checkSsh') {
    const account=await findCredential(input.credentialsId)
    if (!account) throw reject('Select a saved VBR SSH account.',400)
    const result=sshValidation.safeParse(await service.post('ssh',{...connection(input),certificateThumbprint:null}))
    if (!result.success) throw reject(unavailable,502)
    const check=result.data
    if (!['None','Certificate'].includes(check.errorType) || !check.certificateBase64)
      throw reject('VBR could not verify the Proxmox SSH host key. Check the address, SSH account and connectivity.')
    const id=remember({expires:now+10*60_000, scope, serviceId:service.id, target:input, ssh:check.certificateBase64,
      rootWithSudo:account.rootWithSudo, entryThumbprint:check.certificateInfo?.thumbprint??undefined, storages:new Map()})
    return {reviewId:id,ssh:{trusted:check.errorType==='None',fingerprint:check.certificateBase64,keyType:check.sshKeyType??null,keySize:check.sshKeySize??null}}
  }
  const review=reviews.get(input.reviewId)
  if (!review || review.scope!==scope || review.serviceId!==service.id || review.target.sourceKey!==input.sourceKey)
    throw reject('This review expired or its VBR source changed. Reopen the registration.')
  if (input.action==='discover') {
    if (review.nodes) throw reject('Reopen SSH host key review to discover the cluster again.')
    const nodes=await verifyNodes(service,review)
    // Bind the final confirmation to the exact node list returned in this response.
    // A second discovery cannot replace a list the operator is already reviewing.
    const id=remember({...review,nodes,storages:new Map()})
    return {reviewId:id,nodes:nodes.map(node=>node.issue?{...node,thumbprint:null}:node)}
  }
  if (!review.nodes?.length) throw reject('Review the Proxmox cluster nodes before continuing.')
  if (input.action==='storage') {
    if (!review.nodes.some(node=>node.name===input.node)) throw reject('Choose a discovered cluster node.',400)
    const entryPointNodeConnection = {...connection(review.target,review.ssh), certificateThumbprint:review.entryThumbprint??null}
    const result=storageList.safeParse(await service.post('storage',{entryPointNodeConnection,nodeName:input.node}))
    if (!result.success) throw reject(unavailable,502)
    review.storages.set(input.node,new Set(result.data.results.map(store=>store.id)))
    return {storages:result.data.results}
  }
  if (review.nodes.some(node=>node.issue) && input.acceptNodeWarnings!==true)
    throw reject('Confirm the cluster node warnings before registering.')
  const selected = new Map(Object.entries(input.storageByNode ?? {}))
  for (const [node,id] of selected)
    if (!review.storages.get(node)?.has(id)) throw reject('Choose a snapshot storage available for this node.',400)
  // Consume synchronously before any further I/O so a repeated final POST cannot register twice.
  reviews.delete(input.reviewId)
  const nodes=await verifyNodes(service,review)
  if (!sameNodes(nodes,review.nodes)) throw reject('Proxmox cluster membership, node status or a certificate changed. Review the cluster again.')
  const result=await service.post('register',{
    ...connection(review.target,review.ssh),description:review.target.description??'',
    nodes:nodes.map(node=>({name:node.name,ipOrDnsName:node.host,certificateThumbprint:node.trusted||node.issue?'':node.thumbprint,defaultSnapshotStorage:selected.get(node.name)??null})),
  })
  const session=z.object({sessionId:z.string().uuid()}).safeParse(result)
  if (!session.success) throw new VbrRecoveryError('VBR could not confirm registration. Check VBR inventory and sessions before trying again.',502,true)
  return session.data
}
