// Open Backup UI v1.5.0
import path from 'node:path'
import { createPulseSummaryStore } from './pulse-summary-store'
import { cacheRefreshMs } from './cache-settings'
import { ENCRYPTION_KEY } from './encryption'
import { historyWindow, type HistoryDays, type HistoryMode, type HistorySource } from '../overview/history'
import type { InventoryResult } from '../overview/inventory'
import type { PulseWorkloads } from '../overview/workloads'
import type { HistoryResult } from '../overview/history'
import { freshPulseSeed, summarizeHistory, summarizeMissed, type HistoryKey, type PulseHistoryPaging, type PulseHistorySummary, type PulseMissedSummary } from '../overview/summary'

const store = createPulseSummaryStore(path.join(process.cwd(),'data','protection-pulse'), ENCRYPTION_KEY)
export async function readSavedPulse(platform:HistorySource,scope:string) {
  const saved=await store.read(platform,scope)
  if(platform==='vbr') saved.history=Object.fromEntries(Object.entries(saved.history).filter(([,entry])=>entry.value.workloadLinked===true))
  return saved
}

type Section = {section:'inventory'; value:InventoryResult} | {section:'missed'; value:PulseMissedSummary} |
  {section:'history'; key:HistoryKey; value:PulseHistorySummary; observedAt?:string; ranges?:Partial<Record<HistoryDays,PulseHistorySummary>>; paging?:PulseHistoryPaging}

function accessError(error:unknown) {
  return error && typeof error === 'object' && 'status' in error && [401,403].includes(Number(error.status))
}

async function collectAuthorized<Args extends unknown[], Result>(platform:HistorySource, scope:string, startedAt:string,
  read:(...args:Args)=>Promise<unknown>, collect:(checked:typeof read)=>Promise<Result>):Promise<Result> {
  let denied:unknown
  try {
    const result = await collect(async (...args) => {
      try { return await read(...args) }
      catch (error) { if (accessError(error)) denied = error; throw error }
    })
    if (denied) throw denied
    return result
  } catch (error) {
    // Collection adapters can turn denied reads into partial results.
    if (denied || accessError(error)) await store.write(platform,scope,startedAt,{section:'denied'}).catch(()=>{})
    throw denied || error
  }
}

async function saveObservation(platform:HistorySource, scope:string, at:string, result:Section) {
  try { await store.write(platform,scope,at,result) }
  catch { console.warn('[Protection Pulse] Could not save the source summary.') }
}

export async function observeVbmWorkloads(scope:string, read:(path:string)=>Promise<unknown>,
  collect:(checked:typeof read)=>Promise<PulseWorkloads>) {
  const result = await collectAuthorized('vbm',scope,new Date().toISOString(),read,collect)
  await saveObservation('vbm',scope,result.asOf,missedSection(result))
  return result
}

export async function refreshPulseSummary<Args extends unknown[]>(platform:HistorySource, scope:string,
  read:(...args:Args)=>Promise<unknown>, collect:(checked:typeof read)=>Promise<Section>, cachedKey?:'inventory'|'missed'|HistoryKey) {
  // Callers supply a key only after authorizing a managed principal. Manual refresh and
  // continuation requests must reach the live collector even if another view has just saved totals.
  if (cachedKey) {
    const snapshot = await readSavedPulse(platform,scope).catch(()=>undefined)
    const part = cachedKey === 'inventory' || cachedKey === 'missed' ? cachedKey : 'history'
    const seed = cachedKey === 'inventory' || cachedKey === 'missed' ? snapshot?.[cachedKey] : snapshot?.history[cachedKey]
    const mode = part === 'history' ? cachedKey.split(':')[0] as HistoryMode : undefined
    const backfill = platform === 'vbr' && cachedKey.endsWith(':30') && !seed?.value.complete
    if (seed && !backfill && freshPulseSeed(part, seed, Date.now(), mode, cacheRefreshMs())) return seed
  }
  // Timestamp the start of the observation; an earlier request can finish last.
  const startedAt = new Date().toISOString()
  const result = await collectAuthorized(platform,scope,startedAt,read,collect)
  // Local storage errors must never prevent an authorized live read.
  const updatedAt = result.section === 'history' && result.observedAt ? result.observedAt : startedAt
  if(result.section==='history' && !result.value.complete) {
    const previous=(await readSavedPulse(platform,scope).catch(()=>undefined))?.history[result.key]
    // Partial batches are transient and keep the independent observation stamp of
    // previous figures. A failure or tab close cannot replace a completed month.
    if(previous && (previous.value.complete || result.paging)) return {...previous,paging:result.paging ?? {scanned:0,hasMore:false}}
    if(result.paging) return {updatedAt,value:result.value,paging:result.paging}
    if(!result.value.available) return {updatedAt,value:result.value,paging:{scanned:0,hasMore:false}}
  }
  await saveObservation(platform,scope,updatedAt,result)
  const ranges = result.section === 'history' && result.ranges
    ? Object.fromEntries(Object.entries(result.ranges).map(([days,value])=>[days,{updatedAt,value}]))
    : undefined
  return {updatedAt, value:result.value, ...(ranges ? {ranges} : {})}
}

export function inventorySection(value: InventoryResult): Section {
  if (value.previousInventoryAt || (!value.complete && !value.groups.length)) throw new Error('Fresh protected inventory is unavailable.')
  return {section:'inventory',value}
}
export function missedSection(result: PulseWorkloads): Section {
  if (!result.complete && !result.rows.length) throw new Error('Recovery point evidence is unavailable.')
  return {section:'missed',value:summarizeMissed(result)}
}
export function historySection(key: HistoryKey, result: HistoryResult): Section {
  if (!result.available || (!result.complete && !result.rows.length)) throw new Error('Backup history is unavailable.')
  // A complete longer scan covers every shorter range at the same instant.
  // Incomplete pages cannot establish that a smaller window is fully covered.
  const period = Number(key.split(':')[1]), ranges:Partial<Record<HistoryDays,PulseHistorySummary>> = {}
  const mode = key.startsWith('jobs:') ? 'jobs' : 'objects'
  if (result.asOf && result.complete) {
    const observed = new Date(result.asOf)
    for (const days of [1,7,14] as const) {
      if (days >= period) continue
      const {start,end} = historyWindow(days, observed)
      const rows = result.rows.filter(row => {
        const stamp = Date.parse(row.startedAt)
        return stamp >= start && stamp <= end
      })
      ranges[days] = summarizeHistory({...result,rows},mode)
    }
  }
  return {section:'history', key, value:summarizeHistory(result,mode), observedAt:result.asOf, ranges}
}
