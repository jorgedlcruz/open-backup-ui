// Open Backup UI v1.6.0
import { number, optionalReadFailure, readAzurePages, record, rows, text } from './collect'
import type { AzureRead } from './model'

const kinds = ['Snapshot', 'Backup', 'Archive'] as const
type Kind = typeof kinds[number]
type Result = 'MetSla' | 'MissedSla' | 'Removed' | 'NotExecuted' | 'Unknown'
type Raw = Record<string, unknown>
export type SlaPeriod = {
  from: string; to: string; status: Result; percent?: number; processed?: number
}
export type SlaInstance = {
  id: string; resourceId: string; name: string; status: Result; percent?: number
  planned?: number; successful?: number; missed?: number
}
export type SlaSchedule = {
  id: string; policy: string; name: string; template: string; enabled?: boolean
  kind: Kind; target?: number; current: Result; percent?: number
  periods: SlaPeriod[]; instances: SlaInstance[]
}
export type SlaReport = {
  asOf: string; dates: string[]; schedules: SlaSchedule[]; warnings: string[]
}

export function slaDates(asOf: string, days: 7 | 30) {
  const end = Date.parse(asOf.slice(0, 10) + 'T00:00:00Z')
  return Array.from({length: days}, (_, i) => new Date(end - (days - i) * 86400000).toISOString().slice(0, 10))
}

function status(value: unknown): Result {
  switch (value) {
    case 'MetSla': case 'MissedSla': case 'NotExecuted': case 'Removed': return value
    default: return 'Unknown'
  }
}

function date(value: unknown) {
  const day = text(value).slice(0, 10)
  const ms = Date.parse(day)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day ? day : ''
}

// The appliance reports a result per calculated period. Do not expand weekly
// or monthly results into invented daily observations.
function parsePeriods(data: unknown, dates: string[]) {
  if (!Array.isArray(data)) throw new Error('SLA series unavailable.')
  return rows(data).flatMap(item => {
    const from = date(item.from), to = date(item.to)
    if (!from || !to || from > to || to < dates[0] || to > dates[dates.length - 1]) return []
    return [{from, to, status: status(item.status), percent: number(item.achievedSlaPercent),
      processed: number(item.ProcessedObjects ?? item.processedObjects)}]
  }).sort((a,b) => a.to.localeCompare(b.to) || a.from.localeCompare(b.from))
}

export async function readSlaInstances(read: AzureRead, row: Pick<SlaSchedule,'policy'|'kind'>,
  from: string, to: string): Promise<SlaInstance[]> {
  const params = new URLSearchParams({ScheduleType: row.kind, dateFrom: from, dateTo: to})
  // v10 requires repeated parameters. A comma-separated string is rejected.
  for (const value of ['MetSla','MissedSla','Removed']) params.append('SlaComplianceStatusFilter', value)
  const data = record(await read('/api/v10/policy/slaBased/slaInstances/' + encodeURIComponent(row.policy) + '?' + params))
  if (!Array.isArray(data.items)) throw new Error('VM compliance unavailable.')
  return rows(data.items).map((item, index) => ({
    id: row.policy + ':' + row.kind + ':' + (text(item.instanceId) || index),
    resourceId: text(item.instanceId), name: text(item.instanceName) || 'Unnamed VM',
    status: status(item.status), percent: number(item.achievedSlaPercent),
    planned: number(item.planned), successful: number(item.successful), missed: number(item.missed),
  }))
}

// A disabled archive configuration is present even on snapshot-only templates.
function configured(kind: Kind, config: Raw) {
  if (kind === 'Archive') return record(record(config.backup).archive).scheduleEnabled === true
  const configEntry = record(config[kind.toLowerCase()])
  return ['daily','weekly','monthly'].some(key => record(configEntry[key]).scheduleEnabled === true)
}

function schedules(policy: Raw, report: Raw, template: Raw): SlaSchedule[] {
  const id = text(policy.id), config = record(template.slaConfiguration)
  const active = kinds.filter(kind => {
    const detail = record(report[kind.toLowerCase() + 'SlaReport'])
    const result = status(detail.status)
    if (result === 'MetSla' || result === 'MissedSla' || configured(kind, config)) return true
    if (kind === 'Backup' && policy.isBackupConfigured) return true
    if (kind === 'Archive' && policy.isArchiveBackupConfigured) return true
    const run = text(policy[kind.toLowerCase() + 'Status'])
    return !!run && run !== 'NeverExecuted' && run !== 'Unknown'
  })
  // If the template could not be read, retain the policy and ask the appliance
  // for the available schedules rather than silently dropping it.
  return (active.length ? active : kinds).map(kind => {
    const detail = record(report[kind.toLowerCase() + 'SlaReport'])
    return {
      id: id + ':' + kind, policy: id, name: text(policy.name) || text(report.name) || 'Unnamed policy',
      enabled: typeof policy.isEnabled === 'boolean' ? policy.isEnabled : undefined,
      template: text(template.name), target: number(record(config.threshold).metTargetAbove),
      kind, current: status(detail.status), percent: number(detail.achievedSlaPercent), periods: [], instances: [],
    }
  })
}

export function slaFindings(row: SlaSchedule) {
  const findings: string[] = []
  if (row.current === 'MissedSla') findings.push('Current SLA missed')
  if (row.periods.some(p => p.status === 'MissedSla')) findings.push('Missed period')
  if (row.instances.some(i => i.status === 'MissedSla')) findings.push('VM below SLA')
  if (row.instances.some(i => (i.missed ?? 0) > 0)) findings.push('Missed points')
  if (!row.periods.some(p => p.status === 'MetSla' || p.status === 'MissedSla')) findings.push('No period data')
  if (row.current === 'NotExecuted') findings.push('Not executed')
  if (row.current === 'Unknown') findings.push('Report unavailable')
  if (row.periods.some(p => p.status === 'MetSla')) findings.push('Met period')
  return findings
}

export async function collectSlaReport(read: AzureRead, days: 7 | 30, asOf = new Date().toISOString()): Promise<SlaReport> {
  const dates = slaDates(asOf, days)
  const base = '/policy/slaBased/virtualMachines'
  const [policies, reports, templates] = await Promise.all([
    readAzurePages(read, base), readAzurePages(read, base + '/slaReport'), readAzurePages(read, '/policyTemplates/slaTemplate'),
  ])
  if (!policies.complete && !reports.complete && !policies.items.length && !reports.items.length) {
    throw new Error('SLA policies unavailable.')
  }
  const warnings = new Set<string>()
  if (!policies.complete) warnings.add('The appliance returned an incomplete policy list.')
  if (!reports.complete) warnings.add('Some current SLA reports are unavailable.')
  if (!templates.complete) warnings.add('Some template schedules and thresholds are unavailable.')
  const byId = (items: Raw[]) => new Map(items.map(item => [text(item.id), item]))
  const definitions = byId(templates.items), byPolicy = byId(reports.items)
  const all = byId([...reports.items, ...policies.items])
  all.delete('')
  const rows = Array.from(all, ([id, policy]) =>
    schedules(policy, byPolicy.get(id) ?? {}, definitions.get(text(policy.slaPolicyTemplateId)) ?? {})).flat()
  const deadline = Date.now() + 90000
  let next = 0
  async function worker() {
    while (next < rows.length) {
      if (Date.now() > deadline) {
        warnings.add('The collection time limit was reached. Some schedules have no detail.')
        return
      }
      const row = rows[next++]
      const label = row.name + ' · ' + row.kind
      try {
        const data = await read('/api/v10/policy/slaBased/slaTimeSeries/' + encodeURIComponent(row.policy),
          {ScheduleType: row.kind, SlaFilterSessionStatus: 'All'})
        row.periods = parsePeriods(data, dates)
      } catch (error) {
        optionalReadFailure(error)
        warnings.add(label + ' · Period history is unavailable.')
      }
      try {
        // The VM report may cover more days than the retained time series.
        row.instances = await readSlaInstances(read, row, dates[0], dates[days - 1])
      } catch (error) {
        optionalReadFailure(error)
        warnings.add(label + ' · VM results are unavailable.')
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(4, rows.length)}, worker))
  const priority = (row: SlaSchedule) => {
    const findings = slaFindings(row)
    if (findings.some(value => ['Current SLA missed','Missed period','VM below SLA'].includes(value))) return 0
    if (findings.includes('No period data') || findings.includes('Report unavailable')) return 1
    return findings.includes('Missed points') ? 2 : 3
  }
  rows.sort((a,b) => priority(a) - priority(b) || a.name.localeCompare(b.name))
  return {asOf, dates, schedules: rows, warnings: [...warnings]}
}
