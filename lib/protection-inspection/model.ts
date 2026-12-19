// Open Backup UI v1.6.0
export type InspectionMode = 'points' | 'tasks' | 'jobs'
export const inspectionWindows = [7, 30] as const
export const azureMembershipMaxPasses = 8
export type InspectionDays = typeof inspectionWindows[number]
export type InspectionJob = { id: string; name: string }
export const inspectionSessionStatuses = ['success', 'warning', 'failed', 'running', 'other'] as const
export const inspectionRowExclusions = ['empty', 'successOnly'] as const
export type InspectionSessionStatus = typeof inspectionSessionStatuses[number]
export type InspectionRowExclusion = typeof inspectionRowExclusions[number]
export type InspectionStatus = 'retained' | InspectionSessionStatus
export type InspectionEvent = {
  id: string
  at: string
  status: InspectionStatus
  jobId?: string
  jobName?: string
  /** A source-specific policy link, when different from its session link. */
  jobHref?: string
  sessionId?: string
  /** Public job run for a workload task, which can run inside a different child session. */
  jobSessionId?: string
  taskId?: string
  href?: string
  pointHref?: string
  sizeBytes?: number
  sizeKind?: 'original' | 'processed' | 'transferred' | 'stored'
  kind?: string
}
export type InspectionRow = {
  id: string
  name: string
  type: string
  href?: string
  objectRef?: string
  jobs: InspectionJob[]
  complete: boolean
  /** When only particular UTC days are incomplete. Omitted for an unbounded gap. */
  incompleteDates?: string[]
  events: InspectionEvent[]
}
export type InspectionSnapshot = {
  platform?: 'vbr' | 'vbazure'
  mode: InspectionMode
  days: InspectionDays
  asOf: string
  evidenceFrom?: string
  inventoryComplete: boolean
  /** A bounded Azure policy membership lookup can continue on a subsequent read. */
  azureMembershipPending?: boolean
  warnings: string[]
  rows: InspectionRow[]
  /** Real object tasks with several possible owners. Excluded from confirmed event counts. */
  unassignedTasks?: { event: InspectionEvent; candidateIds: string[] }[]
}
export type InspectionFilters = {
  search?: string; job?: string | string[]; type?: string | string[]; evidenceDay?: string; rowId?: string
  status?: InspectionSessionStatus | InspectionSessionStatus[]; hide?: InspectionRowExclusion | InspectionRowExclusion[]
}
export type InspectionPage = InspectionSnapshot & {
  total: number
  offset: number
  nextOffset: number | null
  facets: { jobs: InspectionJob[]; types: string[] }
  dates: string[]
}

export function inspectionDates(asOf: string, days: InspectionDays): string[] {
  const last = new Date(asOf)
  last.setUTCHours(0, 0, 0, 0)
  return Array.from({ length: days }, (_, i) => new Date(last.getTime() - (days - i - 1) * 86_400_000).toISOString().slice(0, 10))
}

type DayCoverage = Pick<InspectionRow, 'complete' | 'incompleteDates'>

export function inspectionDayComplete(row: DayCoverage, date: string) {
  return row.complete || (row.incompleteDates !== undefined && !row.incompleteDates.includes(date))
}

/** Mark a known UTC day on a collector-owned row. A missing timestamp affects the whole window. */
export function markInspectionDayIncomplete(row: DayCoverage, at?: string) {
  if (!row.complete && !row.incompleteDates) return
  row.complete = false
  if (!at) {
    delete row.incompleteDates
    return
  }
  const day = at.slice(0, 10)
  const dates = row.incompleteDates ??= []
  if (!dates.includes(day)) dates.push(day)
}

const cellSeverity: InspectionStatus[] = ['failed', 'warning', 'running', 'other', 'success', 'retained']
export function inspectionOutcomeCounts(events: readonly InspectionEvent[]): Partial<Record<InspectionSessionStatus, number>> {
  const counts: Partial<Record<InspectionSessionStatus, number>> = {}
  for (const { status } of events) {
    if (status !== 'retained') counts[status] = (counts[status] ?? 0) + 1
  }
  return counts
}

export function inspectionCell(events: InspectionEvent[], complete: boolean): { count: number; state: InspectionStatus | 'empty' | 'unknown' } {
  const state = events.length ? cellSeverity.find(status => events.some(event => event.status === status)) ?? 'other'
    : complete ? 'empty' : 'unknown'
  return { count: events.length, state }
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })
const byName = (a: InspectionJob, b: InspectionJob) => collator.compare(a.name, b.name) || a.id.localeCompare(b.id)
function selectionSet(values: string | string[] | undefined) {
  return new Set(Array.isArray(values) ? values : values ? [values] : [])
}

export function selectInspection(snapshot: InspectionSnapshot, filters: InspectionFilters, offset = 0, limit = 25): InspectionPage {
  const days = inspectionDates(snapshot.asOf, snapshot.days)
  const dates = filters.evidenceDay ? days.filter(day => day === filters.evidenceDay) : days
  const allowedDates = new Set(dates)
  const jobs = new Map<string, InspectionJob>()
  const types = new Set<string>()
  const search = filters.search?.trim().toLowerCase()
  const selectedJobs = selectionSet(filters.job)
  const selectedTypes = selectionSet(filters.type)
  const filterEventsByJob = selectedJobs.size > 0 && snapshot.mode !== 'jobs'
  const candidates = snapshot.rows.filter(row => {
    types.add(row.type)
    for (const job of row.jobs) jobs.set(job.id, job)
    if (snapshot.mode === 'jobs') jobs.set(row.id, { id: row.id, name: row.name })
    return (!filters.rowId || row.id === filters.rowId) && (!search || row.name.toLowerCase().includes(search)) &&
      (!selectedTypes.size || selectedTypes.has(row.type)) &&
      (!selectedJobs.size || (snapshot.mode === 'jobs' ? selectedJobs.has(row.id) : row.jobs.some(job => selectedJobs.has(job.id))))
  })
  function scopeRow(row: InspectionRow, scopeDates: Set<string>): InspectionRow {
    const inWindow = row.events.filter(event => scopeDates.has(event.at.slice(0, 10)))
    const events = filterEventsByJob ? inWindow.filter(event => event.jobId && selectedJobs.has(event.jobId)) : inWindow
    const selected = { ...row, events }
    if (row.incompleteDates) {
      selected.incompleteDates = row.incompleteDates.filter(date => scopeDates.has(date))
      selected.complete = selected.incompleteDates.length === 0
      if (selected.complete) delete selected.incompleteDates
    }
    if (filterEventsByJob) {
      for (const event of inWindow) if (!event.jobId) markInspectionDayIncomplete(selected, event.at)
    }
    return selected
  }
  const statuses = selectionSet(filters.status), hide = selectionSet(filters.hide)
  const hideEmpty = hide.has('empty'), hideSuccessOnly = hide.has('successOnly')
  let matches = candidates
  const filterSessions = snapshot.mode !== 'points' && (statuses.size > 0 || hide.size > 0)
  if (filterSessions) {
    // Row inclusion is decided over the selected window, even when opening one day's evidence.
    const windowDates = filters.evidenceDay ? new Set(days) : allowedDates
    matches = candidates.map(row => scopeRow(row, windowDates)).filter(({ events, complete }) => {
      if (statuses.size && !events.some(event => statuses.has(event.status))) return false
      if (hideEmpty) {
        return events.some(({ status }) => status === 'warning' || status === 'failed' || status === 'running' ||
          (status === 'success' && !hideSuccessOnly))
      }
      return !hideSuccessOnly || !complete || !events.length || events.some(event => event.status !== 'success')
    })
  }
  const rows = matches.sort(byName).slice(offset, offset + limit).map(row => {
    const selected = filterSessions && !filters.evidenceDay ? row : scopeRow(row, allowedDates)
    selected.events.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
    return selected
  })
  const next = offset + rows.length
  const pageIds = new Set(rows.map(row => row.id))
  const unassignedTasks = snapshot.unassignedTasks?.flatMap(({ event, candidateIds }) => {
    if (!allowedDates.has(event.at.slice(0, 10)) || (filterEventsByJob && (!event.jobId || !selectedJobs.has(event.jobId)))) return []
    const visible = candidateIds.filter(id => pageIds.has(id))
    return visible.length ? [{ event, candidateIds: visible }] : []
  })
  return { ...snapshot, rows, unassignedTasks: unassignedTasks?.length ? unassignedTasks : undefined,
    total: matches.length, offset, nextOffset: next < matches.length ? next : null,
    facets: { jobs: [...jobs.values()].sort(byName), types: [...types].sort(collator.compare) }, dates }
}
