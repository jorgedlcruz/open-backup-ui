// Open Backup UI v1.4.0
import { inspectionCell, type InspectionEvent, type InspectionFilters, type InspectionPage, type InspectionRow } from './model'

type Report = ReturnType<typeof inspectionReport>
export function inspectionReport(page: InspectionPage, filters: InspectionFilters, rows: InspectionRow[], appOrigin?: string) {
  const link = (href?: string) => appOrigin && href?.startsWith('/vbr/') ? new URL(href, appOrigin).href : href
  return {
    mode: page.mode, asOf: page.asOf, evidenceFrom: page.evidenceFrom, timezone: 'UTC', days: page.days, dates: page.dates,
    filters, inventoryComplete: page.inventoryComplete, warnings: page.warnings, total: rows.length,
    rows: rows.map(({ events, ...row }) => {
      const byDay = new Map<string, InspectionEvent[]>()
      for (const event of events) {
        const day = event.at.slice(0, 10)
        const records = byDay.get(day)
        const evidence = { ...event, href: link(event.href), pointHref: link(event.pointHref) }
        if (records) records.push(evidence)
        else byDay.set(day, [evidence])
      }
      return { ...row, href: link(row.href), cells: page.dates.map(date => {
        const records = byDay.get(date) ?? []
        return { date, ...inspectionCell(records, row.complete), events: records }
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
  const lines = [['Mode', 'Observed at (UTC)', 'Inventory complete', 'Row ID', 'Name', 'Object or job type', 'Object or job link',
    'Oldest source observation (UTC)', 'Row evidence complete', 'Date (UTC)', 'Day status', 'Observed records', 'Record ID', 'Time (UTC)', 'Record type', 'Result',
    'Job ID', 'Job name', 'Session ID', 'Task ID', 'Size (bytes)', 'Size measurement', 'Session link', 'Restore point link'].map(csvCell).join(',')]
  for (const row of report.rows) {
    for (const cell of row.cells) {
      const prefix = [report.mode, report.asOf, String(report.inventoryComplete), row.id, row.name, row.type, row.href,
        report.evidenceFrom, String(row.complete), cell.date, cell.state, cell.state === 'unknown' ? undefined : cell.count]
      for (const event of cell.events.length ? cell.events : [undefined]) {
        lines.push([...prefix, event?.id, event?.at, event?.kind, event?.status, event?.jobId, event?.jobName, event?.sessionId,
          event?.taskId, event?.sizeBytes, event?.sizeKind, event?.href, event?.pointHref].map(csvCell).join(','))
      }
    }
  }
  return lines.join('\r\n')
}

export async function collectInspectionPages(first: InspectionPage, loadPage: (offset: number) => Promise<InspectionPage>) {
  const rows: InspectionRow[] = []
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
    if (page.nextOffset == null) break
    if (!page.rows.length || page.nextOffset !== rows.length || page.nextOffset >= first.total) throw new Error('Incomplete inspection export.')
    offset = page.nextOffset
  }
  if (rows.length !== first.total) throw new Error('Incomplete inspection export.')
  return rows
}

export async function downloadInspection(firstPage: InspectionPage, filters: InspectionFilters, format: 'csv' | 'json',
  loadPage: (offset: number) => Promise<InspectionPage>) {
  const report = inspectionReport(firstPage, filters, await collectInspectionPages(firstPage, loadPage), window.location.origin)
  const blob = format === 'csv' ? new Blob(['\uFEFF', inspectionCsv(report)], { type: 'text/csv;charset=utf-8' })
    : new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `protection-inspection-${report.mode}-${report.dates[0]}-to-${report.dates.at(-1)}.${format}`
  document.body.append(link)
  try { link.click() } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
}
