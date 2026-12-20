// Open Backup UI v1.6.0
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { maxAzureSubscriptions, type AccessInfo } from '../vbazure/azure-access'
import { readAzurePages, text } from '../vbazure/collect'
import { azureRead } from '../vbazure/service'
import { decrypt, encrypt, ENCRYPTION_KEY, LEGACY_DEFAULT_KEY } from './encryption'
import { replaceFile } from './atomic-file'
import type { AzureClient } from './vbazure'

const guid=z.string().regex(/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i).transform(s=>s.toLowerCase())
const group=z.string().trim().regex(/^[\p{L}\p{N}_().-]{1,90}$/u).refine(s=>!s.endsWith('.'))
const unique=(s:string[])=>new Set(s.map(v=>v.toLowerCase())).size===s.length
export const readerSchema=z.object({
  tenantId:guid,clientId:guid,accountId:guid.optional(),secret:z.string().trim().min(1).max(4096),
  costs:z.boolean(),confirmed:z.boolean(),
  scopes:z.array(z.object({subscriptionId:guid,groups:z.array(group).max(50).refine(unique)}).strict()).min(1).max(maxAzureSubscriptions),
}).strict().refine(v=>unique(v.scopes.map(s=>s.subscriptionId)) &&
  (!v.confirmed || v.costs && v.scopes.every(s=>s.groups.length>0)))
export type AzureReader=z.infer<typeof readerSchema>
export class AccessError extends Error {
  constructor(message:string,public status=400){super(message)}
}

// Partition by the appliance, endpoint and operator. Never store this credential
// in sources.json or pass it to the appliance or a client component.
function file(client:AzureClient) {
  if (!/^[a-f\d]{64}$/i.test(client.historyScope)) throw new AccessError('Invalid appliance selection.')
  return path.join(process.cwd(),'data','azure-access',client.historyScope+'.json')
}
export async function readReader(client:AzureClient):Promise<AzureReader|undefined> {
  const location=file(client)
  try {
    const saved=JSON.parse(await fs.readFile(location,'utf8'))
    const parsed=JSON.parse(decrypt(saved.encrypted))
    if (parsed.scope!==client.historyScope) throw Error('Wrong account')
    return readerSchema.parse(parsed.reader)
  } catch(error) {
    if ((error as NodeJS.ErrnoException).code==='ENOENT') return
    throw new AccessError('Could not read the saved Azure connection. Check the server encryption key.',503)
  }
}
export async function storeReader(client:AzureClient,reader?:AzureReader) {
  const location=file(client)
  if (!reader) {await fs.rm(location,{force:true});return}
  if (!ENCRYPTION_KEY || ENCRYPTION_KEY===LEGACY_DEFAULT_KEY) throw new AccessError('Set a private server encryption key before saving Azure access.',503)
  const encrypted=encrypt(JSON.stringify({scope:client.historyScope,reader:readerSchema.parse(reader)}))
  const tmp=location+'.'+randomUUID()+'.tmp'
  await fs.mkdir(path.dirname(location),{recursive:true,mode:0o700})
  try {
    await fs.writeFile(tmp,JSON.stringify({encrypted}),{mode:0o600,flag:'wx'})
    await replaceFile(tmp,location)
  } finally {await fs.unlink(tmp).catch(()=>{})}
}

const id=(v:unknown)=>guid.safeParse(v).data
export async function discoverAccess(client:AzureClient,secure:boolean):Promise<AccessInfo> {
  const read=azureRead(client)
  const [apps,subs,saved]=await Promise.all([
    readAzurePages(read,'/accounts/azure/service'),readAzurePages(read,'/cloudInfrastructure/subscriptions'),readReader(client),
  ])
  const subscriptions=subs.items.flatMap(s=>{
    const subscription=id(s.id),tenantId=id(s.tenantId)
    if (!subscription || !tenantId || s.environment!=='Global' || s.status!=='Active' || s.availability==='NotAvailable') return []
    return [{id:subscription,name:text(s.name)||subscription,tenantId}]
  })
  const accounts=apps.items.flatMap(a=>{
    const accountId=id(a.accountId),tenantId=id(a.tenantId),clientId=id(a.applicationId)
    if (!accountId || !tenantId || !clientId || !Array.isArray(a.subscriptionIds)) return []
    const selected=new Set(a.subscriptionIds.map(id))
    const subscriptionIds=subscriptions.filter(s=>s.tenantId===tenantId && selected.has(s.id)).map(s=>s.id)
    return subscriptionIds.length ? [{accountId,tenantId,clientId,name:text(a.name)||clientId,subscriptionIds}] : []
  })
  const env=process.env
  const environment=!saved && env.VBAZURE_ARM_SOURCE_ID===client.id && !!env.VBAZURE_ARM_CLIENT_SECRET &&
    !!id(env.VBAZURE_ARM_TENANT_ID) && !!id(env.VBAZURE_ARM_CLIENT_ID)
  const connection=saved ? {
    clientId:saved.clientId,tenantId:saved.tenantId,accountId:saved.accountId,
    costs:saved.costs,scopes:saved.scopes,confirmed:saved.confirmed,
  } : environment ? {tenantId:id(env.VBAZURE_ARM_TENANT_ID)!,clientId:id(env.VBAZURE_ARM_CLIENT_ID)!,
    scopes:[],costs:false,confirmed:false,environment:true} : undefined
  return {source:{id:client.id,name:client.name},accounts,subscriptions,connection,secure}
}

export function checkSelection(info:AccessInfo,reader:AzureReader) {
  const app=info.accounts.find(a=>a.accountId===reader.accountId)
  if (reader.accountId && (!app || app.clientId!==reader.clientId || app.tenantId!==reader.tenantId))
    throw new AccessError('This Veeam application has changed. Reload Azure access.',409)
  for (const scope of reader.scopes) {
    if (!info.subscriptions.some(s=>s.tenantId===reader.tenantId && s.id===scope.subscriptionId) ||
      (app && !app.subscriptionIds.includes(scope.subscriptionId)))
      throw new AccessError('Select an active subscription associated with this account.')
  }
}
