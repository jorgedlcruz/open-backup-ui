// Open Backup UI v1.4.0
import type { HistoryDays, HistoryMode, HistoryOutcome, HistoryResult, HistoryRow, HistorySource } from './history'
import type { InventoryResult } from './inventory'
import type { PulseWorkloads } from './workloads'
import { DEFAULT_CACHE_MINUTES } from '../cache/settings'
import { createAttentionTally, selectAttentionCategories, type PulseJobAttention } from './job-attention'

export type Timed<T> = { updatedAt: string; value: T; needsRefresh?: true; retryAt?: number }
export type PulseHistoryPaging = {scanned:number; total?:number; hasMore:boolean; retryAfterMs?:number; preparing?:boolean}
type MissedCounts = { overdue: number; awaitingFirst: number; unknown: number }
export type PulseMissedSummary = MissedCounts & { complete: boolean; warnings: string[]; byCategory?: Record<string, MissedCounts> }
export type OutcomeCounts = Record<HistoryOutcome, number>
export type DailySummary = { day: string; counts: OutcomeCounts }
export type PulseHistorySummary = { days: DailySummary[]; available: boolean; complete: boolean; warnings: string[]; workloadLinked?:true;
  byCategory?: Record<string, DailySummary[]>; unclassified?: number; attention?: PulseJobAttention }
export type PulseParts = { inventory: InventoryResult; missed: PulseMissedSummary; history: PulseHistorySummary }
export type HistoryKey = `${HistoryMode}:${HistoryDays}`
export type PulseSourceSnapshot = {
  inventory?: Timed<InventoryResult>
  missed?: Timed<PulseMissedSummary>
  history: Partial<Record<HistoryKey, Timed<PulseHistorySummary>>>
}
export type PulseSnapshots = Partial<Record<HistorySource, PulseSourceSnapshot>>

export function freshPulseSeed(part:keyof PulseParts, seed:Timed<PulseParts[keyof PulseParts]>, now:number, mode?:HistoryMode, ttlMs = DEFAULT_CACHE_MINUTES * 60_000) {
  if (seed.needsRefresh || (seed.retryAt !== undefined && now >= seed.retryAt)) return false
  const age = now - Date.parse(seed.updatedAt)
  if (!(age >= 0 && age < ttlMs)) return false
  if (part === 'history' && seed.updatedAt.slice(0, 10) !== new Date(now).toISOString().slice(0, 10)) return false
  if (part === 'inventory') return true
  if (part === 'history' && mode === 'jobs' && !('attention' in seed.value && seed.value.attention)) return false
  if (!('byCategory' in seed.value) || !seed.value.byCategory) return false
  return part === 'missed' || ('unclassified' in seed.value && typeof seed.value.unclassified === 'number')
}

export function summarizeMissed({ rows, complete, warnings }: PulseWorkloads): PulseMissedSummary {
  const totals = {overdue:0, awaitingFirst:0, unknown:0}
  const byCategory: Record<string, MissedCounts> = {}
  for (const {status, category} of rows) {
    if (status === 'current') continue
    const key = status === 'awaiting-first' ? 'awaitingFirst' : status
    totals[key]++
    const bucket = byCategory[category] ??= {overdue:0, awaitingFirst:0, unknown:0}
    bucket[key]++
  }
  return {...totals, complete, warnings, byCategory}
}

function dayBucket(days: Map<string, DailySummary>, day: string) {
  let bucket = days.get(day)
  if (!bucket) {
    bucket = {day, counts: {success:0, warning:0, failed:0, other:0}}
    days.set(day, bucket)
  }
  return bucket.counts
}

function ordered(days: Map<string, DailySummary>) {
  return [...days.values()].sort((a,b) => a.day.localeCompare(b.day))
}

export function createHistoryTally(mode?: HistoryMode, asOf?: string) {
  const attention = mode === 'jobs' ? createAttentionTally() : undefined
  const days = new Map<string, DailySummary>()
  const categories = new Map<string, Map<string, DailySummary>>()
  let unclassified = 0
  function add(row:HistoryRow) {
    if (!row.finishedAt || !asOf || row.finishedAt <= asOf) attention?.add(row)
    const day = row.startedAt.slice(0, 10)
    dayBucket(days,day)[row.outcome]++
    if (!row.category) { unclassified++; return }
    let grouped = categories.get(row.category)
    if (!grouped) { grouped = new Map(); categories.set(row.category, grouped) }
    dayBucket(grouped,day)[row.outcome]++
  }
  function summary(available:boolean,complete:boolean,warnings:string[]):PulseHistorySummary {
    // A page can continue accumulating while a preceding response is being written.
    const copy = (group:Map<string,DailySummary>) => ordered(group).map(({day,counts})=>({day,counts:{...counts}}))
    return {days:copy(days),available,complete,warnings,unclassified,...(attention ? {attention:attention.summary()} : {}),
      byCategory:Object.fromEntries([...categories].map(([key,grouped])=>[key,copy(grouped)]))}
  }
  return {add,summary}
}
export function summarizeHistory({rows,available,complete,warnings,asOf}:HistoryResult, mode?:HistoryMode):PulseHistorySummary {
  const tally=createHistoryTally(mode,asOf)
  for(const row of rows) tally.add(row)
  return tally.summary(available,complete,warnings)
}

// An empty selection means All. Older snapshots contain totals only and can still serve All.
export function selectMissedCategories(summary: PulseMissedSummary, categories: readonly string[]): PulseMissedSummary | undefined {
  if (!categories.length) return summary
  if (!summary.byCategory) return undefined
  const counts = {overdue:0, awaitingFirst:0, unknown:0}
  for (const category of new Set(categories)) {
    const bucket = summary.byCategory[category]
    if (!bucket) continue
    counts.overdue += bucket.overdue
    counts.awaitingFirst += bucket.awaitingFirst
    counts.unknown += bucket.unknown
  }
  return {...summary,...counts}
}

export function selectHistoryCategories(summary: PulseHistorySummary, categories: readonly string[]): PulseHistorySummary | undefined {
  if (!categories.length) return summary
  if (!summary.byCategory) return undefined
  const selected = new Map<string,DailySummary>()
  for (const category of new Set(categories)) {
    for (const {day,counts} of summary.byCategory[category] ?? []) {
      const total = dayBucket(selected,day)
      for (const status of ['success','warning','failed','other'] as const) total[status] += counts[status]
    }
  }
  const unattributed = (summary.unclassified ?? 0) > 0
  return {...summary, days:ordered(selected), complete:summary.complete && !unattributed,
    ...(summary.attention ? {attention:selectAttentionCategories(summary.attention,categories)} : {}),
    available:summary.available && (!unattributed || selected.size > 0),
    warnings:unattributed ? [...summary.warnings,'Some sessions do not report a workload type. Only sessions with a matching type are shown.'] : summary.warnings}
}
