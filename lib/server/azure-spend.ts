// Open Backup UI v1.6.0
import { createHash } from 'node:crypto'
import type { AzureClient } from './vbazure'
import { AccessError, checkSelection, discoverAccess, readReader, type AzureReader } from './azure-access'
import { readSpend } from './azure-vm-arm'
import { type SpendResponse } from '../vbazure/azure-access'
import { comparePortfolio } from '../vbazure/cost-variance'
import { cached, type Pending } from '../vbazure/service'
import { historyStore } from './azure-cost-collector'

const cache=new Map<string,Pending<SpendResponse>>()

export async function azureSpend(client:AzureClient,refresh:boolean):Promise<SpendResponse> {
  const reader=await readReader(client)
  if (!reader || !reader.costs) return {source:client.id,status:reader?'disabled':'disconnected'}
  const now=new Date()
  const revision=(value:AzureReader)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
  const key=[client.scope,revision(reader),now.toISOString().slice(0,10)].join(':')
  const result=await cached(cache,key,async():Promise<SpendResponse>=>{
    const info=await discoverAccess(client,false)
    checkSelection(info,reader)
    const [spends,{snapshots}]=await Promise.all([readSpend(client.id,reader,now),historyStore.list(client.historyScope,31)])
    const currencies=new Set(spends.flatMap(s=>s.days.map(row=>row.currency)))
    const scopes=reader.scopes.map(({subscriptionId,groups},i)=>{
      const name=info.subscriptions.find(s=>s.id===subscriptionId)!.name
      const charges=new Map<string,number>()
      for(const {currency,actual} of spends[i].days) charges.set(currency,(charges.get(currency)??0)+actual)
      return {name,groups,totals:Array.from(charges,([currency,amount])=>({currency,amount}))}
    })
    return {source:client.id,status:'ready',asOf:now.toISOString(),scopes,
      comparisons:[...currencies].sort().map(code=>comparePortfolio(spends,snapshots,code,reader.confirmed))}
  },refresh,15*60_000)
  const current=await readReader(client)
  if(!current || revision(current)!==revision(reader)) throw new AccessError('Azure access changed. Refresh Cost Atlas.',409)
  return result
}
