// Open Backup UI v1.5.0
import { page as boundPage, project } from '../mcp/data-page'
import { inspectionCell, inspectionDayComplete, inspectionOutcomeCounts, type InspectionEvent, type InspectionPage, type InspectionRow } from './model'

function rowIdentity(row: InspectionRow) {
  return { ...project(row, 'id name type href complete objectRef'), ...(row.incompleteDates && { incompleteDates: row.incompleteDates }) }
}

function summaryRow(row: InspectionRow, includeOutcomes: boolean) {
  const byDate = new Map<string, InspectionEvent[]>()
  for (const event of row.events) {
    const date = event.at.slice(0, 10)
    const day = byDate.get(date)
    if (day) day.push(event)
    else byDate.set(date, [event])
  }
  return {
    ...rowIdentity(row),
    jobCount: row.jobs.length,
    ...(includeOutcomes && { outcomeCounts: inspectionOutcomeCounts(row.events) }),
    observedDays: [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, events]) => ({
      date, ...inspectionCell(events, inspectionDayComplete(row, date)),
    })),
  }
}

function coverage(page: InspectionPage) {
  return {
    mode: page.mode, asOf: page.asOf, evidenceFrom: page.evidenceFrom, days: page.days, timezone: 'UTC',
    inventoryComplete: page.inventoryComplete, dates: page.dates,
    ...(page.azureMembershipPending && { azureMembershipPending: true }),
    warnings: page.warnings.slice(0, 10).map(message => message.slice(0, 200)),
  }
}

// Keep raw events and unbounded facet lists off the MCP loopback transport.
// The UI and MCP share UTC-day status and the completeness of the underlying evidence.
export function inspectionMcpSummary(page: InspectionPage) {
  const rows = boundPage(page.rows, { offset: 0, limit: page.rows.length }, row => summaryRow(row, page.mode !== 'points'))
  const nextOffset = rows.nextOffset === null ? page.nextOffset : page.offset + rows.nextOffset
  return { ...coverage(page), total: page.total, offset: page.offset, nextOffset, rows: rows.items }
}

export function inspectionMcpEvidence(page: InspectionPage, offset: number, limit: number) {
  const row = page.rows[0]
  const day = page.dates[0] ?? null
  if (!row || !day) return { ...coverage(page), row: null, date: day, total: 0, offset, nextOffset: null, events: [] }
  const events = boundPage(row.events, { offset, limit }, event =>
    project(event, 'id at kind status jobId jobName jobSessionId sessionId taskId sizeBytes sizeKind href pointHref'))
  const possible = page.unassignedTasks?.filter(task => task.candidateIds.includes(row.id) && task.event.at.slice(0, 10) === day)
  const unconfirmed = possible?.length ? boundPage(possible, { offset, limit }, ({ event }) =>
    project(event, 'at status jobId jobName jobSessionId sessionId taskId href')) : undefined
  return {
    ...coverage(page), row: rowIdentity(row), date: day, ...inspectionCell(row.events, inspectionDayComplete(row, day)),
    total: events.matchingLoaded, offset: events.offset, nextOffset: events.nextOffset, events: events.items,
    ...(unconfirmed && { unconfirmedMatches: { total: unconfirmed.matchingLoaded, nextOffset: unconfirmed.nextOffset, tasks: unconfirmed.items } }),
  }
}
