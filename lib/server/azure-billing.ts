// Open Backup UI v1.6.0
import { createHash } from 'node:crypto'
import type { AzureSpend } from '../vbazure/cost-variance'
import type { AzureReader } from './azure-access'
import { ArmError, readSpend } from './azure-vm-arm'
import type { AzureClient } from './vbazure'

type Snapshot = {asOf:string; spends:AzureSpend[]}
type Entry = {last?:Snapshot; pending?:Promise<Snapshot>; throttle?:ArmError}
const ttl = 4 * 60 * 60_000
// Settings and Cost Atlas run in separate Next route bundles. Share only
// complete billing reads in this process, never credentials or access tokens.
const server = globalThis as typeof globalThis & {obuAzureBilling?:Map<string,Entry>}
const entries = server.obuAzureBilling ??= new Map<string,Entry>()

export function readerRevision(reader:AzureReader) {
  return createHash('sha256').update(JSON.stringify(reader)).digest('hex')
}

export function clearBilling(client:AzureClient) {
  for (const key of entries.keys()) if (key.startsWith(client.scope+':')) entries.delete(key)
}

function entryFor(client:AzureClient,reader:AzureReader) {
  const key=client.scope+':'+readerRevision(reader)
  const existing=entries.get(key)
  if (existing) return existing
  if (entries.size>=24) {
    for (const [id,entry] of entries) {
      if (!entry.pending) entries.delete(id)
      if (entries.size<24) break
    }
  }
  const entry:Entry={}
  entries.set(key,entry)
  return entry
}

async function query(client:AzureClient,reader:AzureReader,entry:Entry,refresh:boolean) {
  const now=new Date()
  const asOf=now.toISOString()
  if (entry.pending) return entry.pending
  if (entry.last && entry.last.asOf.slice(0,10)!==asOf.slice(0,10)) delete entry.last
  if ((entry.throttle?.retryAt ?? 0)>now.getTime()) throw entry.throttle
  if (!refresh && !entry.throttle && entry.last && now.getTime()-Date.parse(entry.last.asOf)<ttl) return entry.last
  entry.pending=readSpend(client.id,reader,now).then(spends=>{
    delete entry.throttle
    return entry.last={asOf,spends}
  }).catch((error:unknown)=>{
    // Never serve old charges following an access error or a partial query.
    if (error instanceof ArmError && error.retryAt) entry.throttle=error
    else {delete entry.last; delete entry.throttle}
    throw error
  }).finally(()=>{delete entry.pending})
  return entry.pending
}

// A verification must actually succeed. It never accepts a stale result.
export async function verifyBilling(client:AzureClient,reader:AzureReader) {
  if (!reader.costs) return readSpend(client.id,reader)
  return (await query(client,reader,entryFor(client,reader),true)).spends
}

export async function billingReport(client:AzureClient,reader:AzureReader,refresh:boolean) {
  const entry=entryFor(client,reader)
  try {
    return {snapshot:await query(client,reader,entry,refresh),retryAt:undefined}
  } catch(error) {
    if (!(error instanceof ArmError && error.retryAt)) throw error
    return {snapshot:entry.last,retryAt:new Date(error.retryAt).toISOString()}
  }
}
