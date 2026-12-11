// Open Backup UI v1.5.0
import { inspectionRowExclusions, inspectionSessionStatuses, inspectionWindows, type InspectionFilters, type InspectionMode } from './model'

export function parseInspectionDays(value: string | null) {
  return inspectionWindows.find(days => String(days) === value)
}

function selections<T extends string>(params: URLSearchParams, key: string, allowed: readonly T[]) {
  const values = params.getAll(key)
  const valid = (value: string): value is T => allowed.some(option => option === value)
  if (values.length > allowed.length || !values.every(valid)) return
  return [...new Set(values)]
}

export function inspectionRowFilters(params: URLSearchParams, mode: string | null) {
  const status = selections(params, 'status', inspectionSessionStatuses)
  const hide = selections(params, 'hide', inspectionRowExclusions)
  if (!status || !hide || (mode === 'points' && (status.length || hide.length))) return
  return { ...(status.length && { status }), ...(hide.length && { hide }) }
}

export function parseInspectionQuery(params: URLSearchParams) {
  const allowed = new Set(['mode','days','search','job','type','status','hide','rowId','evidenceDay','limit','offset','refresh','format','eventOffset','eventLimit'])
  for (const key of new Set(params.keys())) {
    if (!allowed.has(key)) return
    if (!['job','type','status','hide'].includes(key) && params.getAll(key).length !== 1) return
  }
  const mode = params.get('mode') ?? 'points', days = parseInspectionDays(params.get('days') ?? '7')
  const refresh = params.get('refresh'), format = params.get('format') ?? 'page'
  if (!['points','tasks','jobs'].includes(mode) || days === undefined ||
      (refresh !== null && !['true','false'].includes(refresh)) || !['page','summary','evidence'].includes(format)) return
  function integer(field: string, fallback: number, min: number, max: number) {
    const text = params.get(field)
    if (text === null) return fallback
    if (!/^\d+$/.test(text)) return
    const value = Number(text)
    return Number.isSafeInteger(value) && value >= min && value <= max ? value : undefined
  }
  const offset = integer('offset', 0, 0, 1_000_000), limit = integer('limit', 25, 1, 50)
  const eventOffset = integer('eventOffset', 0, 0, 1_000_000), eventLimit = integer('eventLimit', 10, 1, 50)
  if (offset === undefined || limit === undefined || eventOffset === undefined || eventLimit === undefined) return
  const rowFilters = inspectionRowFilters(params, mode)
  if (!rowFilters) return
  const filters: InspectionFilters = rowFilters
  for (const field of ['search','job','type','rowId'] as const) {
    const values = [...new Set(params.getAll(field).filter(Boolean))]
    if (values.some(value => value.length > 256 || /[\u0000-\u001f\u007f]/.test(value))) return
    if (values.length === 1) filters[field] = values[0]
    else if (values.length && (field === 'job' || field === 'type')) filters[field] = values
  }
  if (params.has('evidenceDay')) {
    const date = params.get('evidenceDay')!
    const epoch = Date.parse(date + 'T00:00:00Z')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(epoch) || new Date(epoch).toISOString().slice(0, 10) !== date) return
    filters.evidenceDay = date
  }
  if (format === 'evidence' && (!filters.rowId || !filters.evidenceDay)) return
  if (format !== 'evidence' && (params.has('eventOffset') || params.has('eventLimit'))) return
  return { mode: mode as InspectionMode, days, filters, offset, limit, eventOffset, eventLimit, format, refresh: refresh === 'true' }
}
