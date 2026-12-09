// Open Backup UI v1.4.0
import type { InspectionDays, InspectionFilters, InspectionMode } from './model'

export function parseInspectionQuery(params: URLSearchParams) {
  const allowed = new Set(['mode','days','search','job','type','rowId','evidenceDay','limit','offset','refresh','format','eventOffset','eventLimit'])
  for (const key of params.keys()) if (!allowed.has(key) || params.getAll(key).length !== 1) return
  const mode = params.get('mode') ?? 'points', days = params.get('days') ?? '7'
  const refresh = params.get('refresh'), format = params.get('format') ?? 'page'
  if (!['points','tasks','jobs'].includes(mode) || !['7','30','90'].includes(days) ||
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
  const filters: InspectionFilters = {}
  for (const field of ['search','job','type','rowId'] as const) {
    const value = params.get(field)
    if (value && (value.length > 256 || /[\u0000-\u001f\u007f]/.test(value))) return
    if (value) filters[field] = value
  }
  if (params.has('evidenceDay')) {
    const date = params.get('evidenceDay')!
    const epoch = Date.parse(date + 'T00:00:00Z')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(epoch) || new Date(epoch).toISOString().slice(0, 10) !== date) return
    filters.evidenceDay = date
  }
  if (format === 'evidence' && (!filters.rowId || !filters.evidenceDay)) return
  if (format !== 'evidence' && (params.has('eventOffset') || params.has('eventLimit'))) return
  return { mode: mode as InspectionMode, days: Number(days) as InspectionDays, filters, offset, limit, eventOffset, eventLimit, format, refresh: refresh === 'true' }
}
