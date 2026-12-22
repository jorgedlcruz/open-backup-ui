// Open Backup UI v1.6.0
import { z } from 'zod'
import { readAzurePages, record, text } from './collect'
import type { AzureRead } from './model'

const uuid=z.string().regex(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i)
const assignment=z.object({accountId:uuid,subscriptionId:uuid}).strict()
export const networkUpdate=z.object({
  source:z.string().min(1), revision:z.string().length(64), reviewed:z.literal(true),
  draft:z.object({
    enabled:z.boolean(),auto:z.boolean(),repository:z.string().max(500),
    every:z.number().int().min(1).max(60),unit:z.enum(['Minutes','Hours']),
    keep:z.number().int().min(1).max(365),period:z.enum(['Days','Weeks','Months']),
    manual:z.array(assignment).max(10000),
  }).strict(),
}).strict()

export type NetworkDraft=z.infer<typeof networkUpdate>['draft']
type Choice={id:string;name:string}
type Scope={accountId:string;subscriptionId:string;accountName:string;name:string}
export type NetworkPolicyData={
  source:string;sourceName:string;revision:string;asOf:string;draft:NetworkDraft
  discovered:Scope[];assigned:Scope[];available:Scope[];repositories:Choice[];complete:boolean
}

export class NetworkPolicyError extends Error {}
function ensure(condition:unknown):asserts condition {
  if(!condition)throw new NetworkPolicyError('Network configuration is incomplete.')
}

function scope(value:unknown,auto:boolean):Scope[] {
  if(value==null)return []
  ensure(Array.isArray(value))
  return value.flatMap(group=>{
    const row=record(group), account=record(row.azureAccount)
    const list=auto?row.subscriptionsWithPolicies:row.subscriptions
    ensure(Array.isArray(list) && uuid.safeParse(account.accountId).success)
    return list.map(entry=>{
      const sub=record(auto?record(entry).subscription:entry)
      ensure(uuid.safeParse(sub.id).success)
      return {accountId:text(account.accountId),accountName:text(account.accountName)||text(account.accountId),
        subscriptionId:text(sub.id),name:text(sub.name)||text(sub.id)}
    })
  })
}

export function currentPolicy(value:unknown) {
  const row=record(value)
  ensure(typeof row.isEnabled==='boolean' && typeof row.autoDiscoverSubscriptions==='boolean')
  const intervals=(['Minutes','Hours'] as const).filter(k=>row['backupInterval'+k]!=null)
  const periods=(['Days','Weeks','Months'] as const).filter(k=>row['retentionPeriod'+k]!=null)
  // Never replace a schedule or notification structure we cannot round-trip.
  ensure(intervals.length===1 && periods.length===1 && row.isScheduleConfigured!==false)
  ensure(row.targetRepositoryId==null || typeof row.targetRepositoryId==='string')
  const unit=intervals[0],period=periods[0]
  const assigned=scope(row.additionalProtectedResources,false)
  const discovered=scope(row.autoDiscoveredProtectedResources,true)
  const draft:NetworkDraft={
    enabled:row.isEnabled,auto:row.autoDiscoverSubscriptions,repository:text(row.targetRepositoryId),
    every:Number(row['backupInterval'+unit]),unit,keep:Number(row['retentionPeriod'+period]),period,
    manual:assigned.map(({accountId,subscriptionId})=>({accountId,subscriptionId})),
  }
  ensure(networkUpdate.shape.draft.safeParse(draft).success)
  return {draft,assigned,discovered,notifications:row.policyNotificationSettings,id:row.id,usn:row.usn}
}

export async function networkOptions(read:AzureRead){
  const [accounts,repos]=await Promise.all([
    readAzurePages(read,'/accounts/azure/service',{Purpose:'VnetBackup'}),
    readAzurePages(read,'/repositories'),
  ])
  const repositories=repos.items.filter(r=>r.status==='Ready' && r.repositoryType==='Backup' &&
    !record(r.repositoryOwnership).hasAnotherOwner && ['Hot','Cool','Cold'].includes(text(r.storageTier)) && text(r.id))
    .map(r=>({id:text(r.id),name:text(r.name)||text(r.id)}))
  const available:Scope[]=[]
  let complete=accounts.complete && repos.complete
  const allowed=accounts.items.filter(a=>uuid.safeParse(a.accountId).success &&
    (!a.accountState || a.accountState==='Created') && (!Array.isArray(a.purposes)||a.purposes.includes('VnetBackup')))
  for(let i=0;i<allowed.length;i+=4){
    const batch=await Promise.all(allowed.slice(i,i+4).map(async a=>{
      const accountId=text(a.accountId)
      const subscriptions=await readAzurePages(read,'/cloudInfrastructure/subscriptions',{AccountId:accountId})
      if(!subscriptions.complete)complete=false
      return subscriptions.items.filter(s=>uuid.safeParse(s.id).success && s.status==='Active' && s.availability==='Available')
        .map(s=>({accountId,accountName:text(a.name)||accountId,subscriptionId:text(s.id),name:text(s.name)||text(s.id)}))
    }))
    available.push(...batch.flat())
  }
  return {repositories,available,complete}
}

export function updateBody(previous:ReturnType<typeof currentPolicy>, options:Awaited<ReturnType<typeof networkOptions>>, draft:NetworkDraft) {
  ensure(draft.every>=(draft.unit==='Minutes'?5:1) && draft.every<=(draft.unit==='Minutes'?60:24))
  ensure(draft.keep<={Days:365,Weeks:52,Months:12}[draft.period])
  ensure(!draft.enabled || draft.auto || draft.manual.length)
  ensure(!draft.repository || draft.repository===previous.draft.repository || options.repositories.some(r=>r.id===draft.repository))
  const groups=new Map<string,string[]>()
  const ids=new Set<string>()
  for(const {accountId,subscriptionId} of draft.manual){
    const match=(s:Scope)=>s.accountId===accountId && s.subscriptionId===subscriptionId
    ensure((previous.assigned.some(match)||options.available.some(match)) && !ids.has(subscriptionId.toLowerCase()))
    ids.add(subscriptionId.toLowerCase())
    const subscriptions=groups.get(accountId)??[]
    subscriptions.push(subscriptionId)
    groups.set(accountId,subscriptions)
  }
  // Veeam v10 spells this field subscriptionsIds. Auto-discovered entries are read-only.
  return {
    isEnabled:draft.enabled, autoDiscoverSubscriptions:draft.auto,
    ['backupInterval'+draft.unit]:draft.every,['retentionPeriod'+draft.period]:draft.keep,
    targetRepositoryId:draft.repository||null,
    additionalProtectedResources:Array.from(groups,([accountId,subscriptionsIds])=>({accountId,subscriptionsIds})),
    policyNotificationSettings:previous.notifications,
  }
}
