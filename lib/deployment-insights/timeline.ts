// Open Backup UI v1.5.0
import type { CalendarRun, DeploymentInsights } from './model'

export const TIMELINE_DAY = 24 * 60 * 60 * 1000
export const TIMELINE_WINDOW = TIMELINE_DAY / 12

export type TimelineScale = 'day' | 'window'
export type TimelineLane = 'scheduled' | 'actual'
export type TimelineMark = { run: CalendarRun; start: number; end: number | null; left: number; width: number }
export type TimelineRow = { id: string; name: string; scheduled: TimelineMark[]; actual: TimelineMark[] }
export type TimelinePosition = { start: number; scale: TimelineScale }

export function timelineBounds(from: number, through: number, position: TimelinePosition | null) {
  const scale = position?.scale ?? 'day'
  const span = scale === 'day' ? TIMELINE_DAY : TIMELINE_WINDOW
  const first = Math.floor(from / span) * span
  const last = Math.floor((through - 1) / span) * span
  // Start on a full day so opening shortly after midnight still shows the overnight plan.
  const latestFullDay = Math.floor(through / TIMELINE_DAY) * TIMELINE_DAY - TIMELINE_DAY
  const requested = Math.floor((position?.start ?? latestFullDay) / span) * span
  const start = Math.max(first, Math.min(last, requested))
  return { start, span, scale, first, last }
}

/** Scheduled marks are points. Actuals intersect the window for their full measured length. */
export function timelineRows(calendar: DeploymentInsights['calendar'], start: number, span: number, from: number, through: number, jobId: string) {
  const rows = new Map<string, TimelineRow>()
  const first = Math.max(start, from), last = Math.min(start + span, through)
  if (last <= first) return []
  for (const lane of ['scheduled', 'actual'] as const) {
    for (const run of calendar[lane]) {
      if (jobId && run.jobId !== jobId) continue
      const at = Date.parse(run.start)
      if (!Number.isFinite(at) || at >= last) continue
      const reportedEnd = lane === 'actual' && run.end ? Date.parse(run.end) : NaN
      const end = reportedEnd >= at ? reportedEnd : null
      if (at < first && (end === null || end <= first)) continue
      const visibleStart = Math.max(at, first)
      const left = 100 * (visibleStart - start) / span
      const width = end === null ? 0 : 100 * (Math.min(end, last) - visibleStart) / span
      let row = rows.get(run.jobId)
      if (!row) {
        row = { id: run.jobId, name: run.jobName, scheduled: [], actual: [] }
        rows.set(row.id, row)
      }
      row[lane].push({ run, start: at, end, left, width })
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}
