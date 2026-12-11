// Open Backup UI v1.5.0
import type { HistoryRow, HistorySource } from './history'

type AttentionStatus = 'failed' | 'warning'
type Counts = Record<AttentionStatus, number>
export type PulseAttentionJob = {
  source: HistorySource
  jobId: string
  sessionId: string
  name: string
  status: AttentionStatus
  latestAt: string
  lastSuccessAt: string | null
  consecutiveFailures: number
  href: string
  category?: string
}
export type PulseJobAttention = Counts & {
  rows: PulseAttentionJob[]
  omitted: number
  unlinked: number
  byCategory: Record<string, Counts>
}

export function compareAttentionJobs(a: PulseAttentionJob, b: PulseAttentionJob) {
  return Number(b.status === 'failed') - Number(a.status === 'failed')
    || b.consecutiveFailures - a.consecutiveFailures || b.latestAt.localeCompare(a.latestAt)
    || a.name.localeCompare(b.name) || a.source.localeCompare(b.source) || a.jobId.localeCompare(b.jobId)
}

type Run = { order: string; at: string; row: HistoryRow }
type Job = { latest: Run; lastSuccessAt: string | null; lastNonFailure: string; failures: string[] }

// Paged scans may deliver concurrent or older attempts out of order. Keep one
// display row per job and just the keys needed to count its current failure streak.
export function createAttentionTally() {
  const jobs = new Map<string, Job>()
  let unlinked = 0
  function add(row: HistoryRow) {
    if (row.outcome === 'other') return
    if (!row.jobId || !row.sessionId || !row.href) {
      unlinked++
      return
    }
    const at = row.finishedAt ?? row.startedAt
    // In a timestamp tie show the more severe result, then use the stable native ID.
    const rank = row.outcome === 'failed' ? '2' : row.outcome === 'warning' ? '1' : '0'
    const order = at + rank + row.sessionId
    const key = row.source + ':' + row.jobId
    let job = jobs.get(key)
    if (!job) {
      job = { latest: {order, at, row}, lastSuccessAt: null, lastNonFailure: '', failures: [] }
      jobs.set(key, job)
    } else if (order > job.latest.order) {
      job.latest = {order, at, row}
    }
    if (row.outcome === 'success' && (!job.lastSuccessAt || at > job.lastSuccessAt)) job.lastSuccessAt = at
    if (row.outcome === 'failed') {
      if (order > job.lastNonFailure) job.failures.push(order)
    } else if (order > job.lastNonFailure) {
      job.lastNonFailure = order
      job.failures = job.failures.filter(failure => failure > order)
    }
  }
  function summary(): PulseJobAttention {
    const totals: PulseJobAttention = {rows: [], failed: 0, warning: 0, omitted: 0, unlinked, byCategory: {}}
    const buckets = new Map<string, PulseAttentionJob[]>()
    for (const {latest: {at, row}, failures, lastSuccessAt} of jobs.values()) {
      if (row.outcome !== 'failed' && row.outcome !== 'warning') continue
      const job: PulseAttentionJob = {
        source: row.source, jobId: row.jobId!, sessionId: row.sessionId!, name: (row.jobName || row.name).slice(0,180),
        category: row.category, latestAt: at, status: row.outcome, consecutiveFailures: failures.length,
        lastSuccessAt, href: row.href!,
      }
      totals[job.status]++
      if (job.category) {
        const counts = totals.byCategory[job.category] ??= {failed:0, warning:0}
        counts[job.status]++
      }
      const bucket = (job.category ?? '') + ':' + job.status
      const rows = buckets.get(bucket) ?? []
      rows.push(job)
      buckets.set(bucket, rows)
    }
    // Bound saved names and session links independently of the number of jobs.
    // Each workload filter retains its own highest-priority failures and warnings.
    for (const rows of buckets.values()) totals.rows.push(...rows.sort(compareAttentionJobs).slice(0,10))
    totals.rows.sort(compareAttentionJobs)
    totals.omitted = totals.failed + totals.warning - totals.rows.length
    return totals
  }
  return {add, summary}
}

export function selectAttentionCategories(attention: PulseJobAttention, categories: readonly string[]): PulseJobAttention {
  const selected = new Set(categories)
  const rows = attention.rows.filter(row => row.category && selected.has(row.category))
  let failed = 0, warning = 0
  for (const category of selected) {
    failed += attention.byCategory[category]?.failed ?? 0
    warning += attention.byCategory[category]?.warning ?? 0
  }
  return {...attention, rows, failed, warning, omitted: failed + warning - rows.length}
}
