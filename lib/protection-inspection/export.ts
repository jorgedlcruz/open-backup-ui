// Open Backup UI v1.6.0
import { inspectionCell, inspectionDayComplete, type InspectionEvent, type InspectionFilters, type InspectionPage, type InspectionRow } from './model'

type Report = ReturnType<typeof inspectionReport>
export function inspectionReport(page: InspectionPage, filters: InspectionFilters, rows: InspectionRow[], appOrigin?: string) {
  const link = (href?: string) => appOrigin && href && /^\/(?:vbr|vbazure)\//.test(href) ? new URL(href, appOrigin).href : href
  return {
    platform: page.platform,
    mode: page.mode, asOf: page.asOf, evidenceFrom: page.evidenceFrom, timezone: 'UTC', days: page.days, dates: page.dates,
    filters, inventoryComplete: page.inventoryComplete, warnings: page.warnings, total: rows.length,
    unconfirmedTasks: page.unassignedTasks?.map(({candidateIds, event}) => ({
      candidateIds, event: { ...event, href: link(event.href) },
    })),
    rows: rows.map(({ events, ...row }) => {
      const byDay = new Map<string, InspectionEvent[]>()
      for (const event of events) {
        const day = event.at.slice(0, 10)
        const records = byDay.get(day)
        const evidence = { ...event, href: link(event.href), pointHref: link(event.pointHref), jobHref: link(event.jobHref) }
        if (records) records.push(evidence)
        else byDay.set(day, [evidence])
      }
      return { ...row, href: link(row.href), cells: page.dates.map(date => {
        const records = byDay.get(date) ?? []
        const complete = inspectionDayComplete(row, date)
        return { date, complete, ...inspectionCell(records, complete), events: records }
      }) }
    }),
  }
}

function csvCell(value: string | number | undefined) {
  const text = String(value ?? '')
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + safe.replaceAll('"', '""') + '"'
}

export function inspectionCsv(report: Report) {
  const azure = report.platform === 'vbazure'
  const lines = [['Mode', 'Observed at (UTC)', 'Inventory complete', 'Row ID', 'Name', 'Object or job type', 'Object or job link',
    'Oldest source observation (UTC)', 'Row evidence complete', 'Date (UTC)', 'Day status', 'Observed records', 'Record ID', 'Time (UTC)', 'Record type', 'Result',
    'Job ID', 'Job name', 'Session ID', 'Task ID', 'Size (bytes)', 'Size measurement', 'Session link', 'Restore point link', 'Day evidence complete', 'Candidate workload IDs', 'Job session ID',
    ...(azure ? ['Region', 'Policy link'] : [])].map(csvCell).join(',')]
  for (const row of report.rows) {
    for (const cell of row.cells) {
      const prefix = [report.mode, report.asOf, String(report.inventoryComplete), row.id, row.name, row.type, row.href,
        report.evidenceFrom, String(row.complete), cell.date, cell.state, cell.state === 'unknown' ? undefined : cell.count]
      for (const event of cell.events.length ? cell.events : [undefined]) {
        lines.push([...prefix, event?.id, event?.at, event?.kind, event?.status, event?.jobId, event?.jobName, event?.sessionId,
          event?.taskId, event?.sizeBytes, event?.sizeKind, event?.href, event?.pointHref, String(cell.complete), '', event?.jobSessionId,
          ...(azure ? [row.objectRef, event?.jobHref] : [])].map(csvCell).join(','))
      }
    }
  }
  for (const {event, candidateIds} of report.unconfirmedTasks ?? []) {
    lines.push([report.mode, report.asOf, String(report.inventoryComplete), '', '', '', '', report.evidenceFrom, '',
      event.at.slice(0, 10), 'Unconfirmed workload match', '', event.id, event.at, event.kind, event.status,
      event.jobId, event.jobName, event.sessionId, event.taskId, event.sizeBytes, event.sizeKind, event.href, '', '', candidateIds.join(' '), event.jobSessionId]
      .map(csvCell).join(','))
  }
  return lines.join('\r\n')
}

export async function collectInspectionPages(first: InspectionPage, loadPage: (offset: number) => Promise<InspectionPage>) {
  const rows: InspectionRow[] = []
  const tasks = new Map<string, {event: InspectionEvent; candidateIds: Set<string>}>()
  const ids = new Set<string>()
  let offset = 0
  while (true) {
    const page = offset === first.offset ? first : await loadPage(offset)
    if (page.asOf !== first.asOf || page.mode !== first.mode || page.days !== first.days || page.total !== first.total ||
        page.offset !== offset || page.dates.join() !== first.dates.join()) {
      throw new Error('Inspection data changed during export. Refresh the view and export again.')
    }
    for (const row of page.rows) {
      if (ids.has(row.id)) throw new Error('Inspection data changed during export. Refresh the view and export again.')
      ids.add(row.id)
      rows.push(row)
    }
    for (const {event, candidateIds} of page.unassignedTasks ?? []) {
      const existing = tasks.get(event.id)
      if (existing) {
        for (const id of candidateIds) existing.candidateIds.add(id)
      } else {
        tasks.set(event.id, {event, candidateIds: new Set(candidateIds)})
      }
    }
    if (page.nextOffset == null) break
    if (!page.rows.length || page.nextOffset !== rows.length || page.nextOffset >= first.total) throw new Error('Incomplete inspection export.')
    offset = page.nextOffset
  }
  if (rows.length !== first.total) throw new Error('Incomplete inspection export.')
  const unassignedTasks = [...tasks.values()].map(({event, candidateIds}) => ({event, candidateIds: [...candidateIds]}))
  return { rows, unassignedTasks: unassignedTasks.length ? unassignedTasks : undefined }
}

export async function downloadInspection(firstPage: InspectionPage, filters: InspectionFilters, format: 'csv' | 'json',
  loadPage: (offset: number) => Promise<InspectionPage>) {
  const {rows, unassignedTasks} = await collectInspectionPages(firstPage, loadPage)
  const report = inspectionReport({ ...firstPage, unassignedTasks }, filters, rows, window.location.origin)
  const blob = format === 'csv' ? new Blob(['\uFEFF', inspectionCsv(report)], { type: 'text/csv;charset=utf-8' })
    : new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  const filename = report.platform === 'vbazure' ? `azure-object-atlas-${report.mode}`
    : report.mode === 'jobs' ? 'job-atlas' : `workload-atlas-${report.mode}`
  link.download = `${filename}-${report.dates[0]}-to-${report.dates.at(-1)}.${format}`
  document.body.append(link)
  try { link.click() } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
}
