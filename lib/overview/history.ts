// Open Backup UI v1.5.0
export type HistorySource = 'vbr' | 'vbm'
export type HistoryMode = 'jobs' | 'objects'
export type HistoryDays = 1 | 7 | 14 | 30
export type HistoryOutcome = 'success' | 'warning' | 'failed' | 'other'
export type HistoryRow = {
  id: string
  source: HistorySource
  name: string
  startedAt: string
  outcome: HistoryOutcome
  href: string | null
  resultMessage?: string
  sessionId?: string
  jobId?: string
  jobName?: string
  finishedAt?: string
  recordType?: string
  category?: string
  restorePointId?: string
}
export type HistoryResult = {
  rows: HistoryRow[]
  available: boolean
  complete: boolean
  warnings: string[]
  asOf?: string
}
export type HistoryCoverage = Partial<Record<HistorySource, 'available' | 'partial' | 'unavailable'>>
export const unsupportedVbmObjects: HistoryResult = {
  rows: [], available: false, complete: false,
  warnings: ['Microsoft 365 reports job outcomes and processed-object totals. Individual object outcomes are unavailable.'],
}

export function parseHistoryQuery(params: URLSearchParams) {
  const mode = params.get('mode') ?? 'jobs'
  const rawDays = params.get('days') ?? '14'
  const day = params.get('day')
  const asOf = params.get('asOf')
  if (asOf !== null && (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(asOf) || !Number.isFinite(Date.parse(asOf)) || new Date(asOf).toISOString() !== asOf || Date.parse(asOf) > Date.now())) return null
  if (day !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10) !== day)) return null
  if ((mode !== 'jobs' && mode !== 'objects') || !['1', '7', '14', '30'].includes(rawDays)) return null
  return { mode, days: Number(rawDays) as HistoryDays, ...(day ? {day} : {}), ...(asOf ? {asOf} : {}) } as const
}

export function historyWindow(days: HistoryDays, now: Date, day?: string) {
  const dayStart = day ? Date.parse(day + 'T00:00:00Z') : undefined
  const periodStart = days === 1 ? now.getTime() - 86400_000 : Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - days + 1)
  const start = dayStart === undefined ? periodStart : days === 1 ? Math.max(periodStart, dayStart) : dayStart
  const end = dayStart === undefined ? now.getTime() : Math.min(now.getTime(), dayStart + 86400_000 - 1)
  return { start, end, after: new Date(start - 1).toISOString() }
}

export function mergeHistory(results: readonly {source: HistorySource; result: HistoryResult}[]) {
  const sourceAvailability: HistoryCoverage = {}
  for (const {source, result} of results) {
    sourceAvailability[source] = !result.available ? 'unavailable' : result.complete ? 'available' : 'partial'
  }
  return {
    rows: results.flatMap(({result}) => result.rows).sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id)),
    available: results.some(({result}) => result.available),
    complete: results.length > 0 && results.every(({result}) => result.available && result.complete),
    warnings: results.flatMap(({result}) => result.warnings),
    sourceAvailability,
  }
}
