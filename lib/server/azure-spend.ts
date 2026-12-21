// Open Backup UI v1.6.0
import type { AzureClient } from './vbazure'
import { AccessError, checkSelection, discoverAccess, readReader } from './azure-access'
import { billingReport, readerRevision } from './azure-billing'
import { type SpendResponse } from '../vbazure/azure-access'
import { comparePortfolio } from '../vbazure/cost-variance'
import { backupSpend, usdComparison } from '../vbazure/backup-spend'
import { discoverBackupResources } from '../vbazure/backup-resources'
import { azureRead, cached, type Pending } from '../vbazure/service'
import { historyStore } from './azure-cost-collector'

const discovery=new Map<string,Pending<Awaited<ReturnType<typeof discoverBackupResources>>>>()

export async function azureSpend(client:AzureClient,refresh:boolean):Promise<SpendResponse> {
  const reader=await readReader(client)
  if (!reader || !reader.costs) return {source:client.id,status:reader?'disabled':'disconnected'}
  const info=await discoverAccess(client,false)
  checkSelection(info,reader)
  const [{snapshot,retryAt},{snapshots}]=await Promise.all([
    billingReport(client,reader,refresh),historyStore.list(client.historyScope,31),
  ])
  // Reuse discovery for all viewers of this billing snapshot, including
  // throttled refreshes. Never expose raw billing or resource IDs to the UI.
  const inventory=snapshot && await cached(discovery,client.scope+':'+readerRevision(reader)+':'+snapshot.asOf,
    ()=>discoverBackupResources(azureRead(client),reader.scopes.map(s=>s.subscriptionId)),false,15*60_000)
  const current=await readReader(client)
  if(!current || readerRevision(current)!==readerRevision(reader)) throw new AccessError('Azure access changed. Refresh Cost Atlas.',409)
  if(!snapshot) return {source:client.id,status:'throttled',retryAt}
  const {asOf,spends}=snapshot
  const currencies=new Set(spends.flatMap(s=>s.days.map(row=>row.currency)))
  const scopes=reader.scopes.map(({subscriptionId,groups},i)=>{
    const name=info.subscriptions.find(s=>s.id===subscriptionId)!.name
    const charges=new Map<string,number>()
    for(const {currency,actual} of spends[i].days) charges.set(currency,(charges.get(currency)??0)+actual)
    return {name,groups,totals:Array.from(charges,([currency,amount])=>({currency,amount}))}
  })
  return {source:client.id,status:'ready',asOf,retryAt,scopes,
    backup:inventory && backupSpend(spends,scopes.map((s,i)=>({...s,subscriptionId:reader.scopes[i].subscriptionId})),
      inventory,snapshots,reader.confirmed),
    usdComparison:usdComparison(spends,snapshots,reader.confirmed),
    comparisons:[...currencies].sort().map(code=>comparePortfolio(spends,snapshots,code,reader.confirmed))}
}
