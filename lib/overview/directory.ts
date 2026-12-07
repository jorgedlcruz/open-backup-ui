// Open Backup UI v1.4.0
import { matchesPulseCategory, pulseSectionForCategory, pulseSectionLabel, readPulseFilters, type PulseFilters } from './pulse-filters'
import type { PulseWorkload } from './workloads'

export const statusLabels = {
  overdue: 'Overdue', 'awaiting-first': 'Awaiting first backup', current: 'On schedule', unknown: 'Unknown',
}
export const outcomeLabels = { success: 'Succeeded', warning: 'Warning', failed: 'Failed', other: 'Other' }
export const sourceLabel = (source: 'vbr' | 'vbm', category?:string) => pulseSectionLabel(pulseSectionForCategory(source,category))
export function vbrDirectoryLabel(filters:PulseFilters) {
  const labels = new Set(filters.categories.filter(id=>id.startsWith('vbr-')).map(id=>sourceLabel('vbr',id)))
  return labels.size === 1 ? [...labels][0] : 'VBR'
}
// A session can belong to a mixed job or have no workload attribution at all.
export const activitySourceLabel = (row:{source:'vbr'|'vbm';category?:string}) =>
  row.source === 'vbr' && !row.category ? 'VBR' : sourceLabel(row.source,row.category)
export const searchText = (query: string, values: (string | null | undefined)[]) =>
  values.some(value => value?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))

export function filterPulseWorkloads(rows: PulseWorkload[], params: Pick<URLSearchParams, 'get'>,
  translate: (key: string) => string = key => key) {
  const filters = readPulseFilters(params,['vbr','vbm']), subtype = params.get('subtype')
  const status = params.get('status'), coverage = params.get('coverage'), type = params.get('type'), search = params.get('q') || ''
  return rows.filter(row => matchesPulseCategory(filters,row.platform,row.category)
    && (subtype === null || row.subtype === subtype) && (!type || row.type === type)
    && (!coverage || (coverage === 'protected' && row.protected === true))
    && (!status || (status === 'missed' ? row.status === 'overdue' || row.status === 'awaiting-first' : row.status === status))
    && (!search || searchText(search, [row.name,row.type,translate(row.type),row.platform,sourceLabel(row.platform,row.category),
      translate(sourceLabel(row.platform,row.category)),row.lastBackupJob?.name,...row.jobs.map(job => job.name)])))
    .sort((a,b) => (Date.parse(a.dueAt || '') || Infinity) - (Date.parse(b.dueAt || '') || Infinity) || a.name.localeCompare(b.name))
}

// Only a point observed under one specific workload can identify the protected object for a task.
export function workloadsByPoint(rows: PulseWorkload[]) {
  const index = new Map<string, PulseWorkload | null>()
  for (const row of rows) {
    if (row.platform !== 'vbr') continue
    for (const point of row.pointIds || []) {
      const key = point.toLowerCase(), previous = index.get(key)
      index.set(key, previous === undefined || previous?.key === row.key ? row : null)
    }
  }
  return index
}

const timeUnits = [['year',31536000000],['month',2592000000],['day',86400000],['hour',3600000],['minute',60000]] as const
function durationUnit(milliseconds: number) {
  return timeUnits.find(([,size]) => Math.abs(milliseconds) >= size) ?? ['second',1000] as const
}
export function relativeProtection(value: string, now: number, locale: string) {
  const difference = Date.parse(value) - now
  if (!Number.isFinite(difference)) return null
  const [unit, scale] = durationUnit(difference)
  return new Intl.RelativeTimeFormat(locale, {numeric:'auto'}).format(Math.trunc(difference / scale), unit)
}

export function delayDuration(milliseconds:number,locale:string) {
  const [unit,scale] = durationUnit(milliseconds)
  return new Intl.NumberFormat(locale,{style:'unit',unit,unitDisplay:'long'}).format(Math.floor(Math.max(0,milliseconds) / scale))
}
