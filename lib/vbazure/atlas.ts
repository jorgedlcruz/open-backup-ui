// Open Backup UI v1.6.0
import {
  inspectionDates, selectInspection, type InspectionDays, type InspectionEvent,
  type InspectionFilters, type InspectionRow, type InspectionSnapshot,
} from '../protection-inspection/model'
import type { AzureEvent, AzureInventory } from './model'
import { hrefFor, sessionHref } from './links'

export type AtlasMode = 'points' | 'tasks'
export type AtlasFilters = InspectionFilters & { protection: string[]; region: string[]; pointState: string[] }

function scopedEvent(event: AzureEvent, mode: AtlasMode, object: string, names: Map<string, string>): InspectionEvent {
  const policy = event.policyId && names.has(event.policyId) ? event.policyId : undefined
  const point = mode === 'points'
  return {
    id: event.id, at: event.at, status: event.status,
    jobId: event.policyId, jobName: policy && names.get(policy),
    jobHref: policy && (event.sessionId ? sessionHref(event.sessionId,policy) : hrefFor('jobs',{policy})),
    sessionId: event.sessionId,
    href: event.sessionId ? sessionHref(event.sessionId,policy,{object,attempt:point ? undefined : event.id}) : undefined,
    taskId: point ? undefined : event.id,
    pointHref: point ? hrefFor('objects',{object,point:event.id}) : undefined,
    kind: [...new Set([event.kind, event.pointType, event.tier, event.message === 'Corrupted' && 'Corrupted'].filter(Boolean))].join(' · '),
    sizeBytes: event.sizeBytes,
    sizeKind: point && event.sizeBytes != null ? 'stored' : undefined,
  }
}

export function azureAtlasSnapshot(inventory: AzureInventory, mode: AtlasMode, days: InspectionDays,
  { protection, region }: Pick<AtlasFilters, 'protection' | 'region'>): InspectionSnapshot {
  const names = new Map(inventory.policies.map(policy => [policy.id, policy.name]))
  const dates = new Set(inspectionDates(inventory.asOf, days))
  const rows: InspectionRow[] = []
  for (const item of inventory.objects) {
    if (region.length && !region.includes(item.region || 'Unknown')) continue
    const href = hrefFor('objects',{object:item.id})
    const source = mode === 'points' ? item.points : item.tasks
    const events = source.filter(event => dates.has(event.at.slice(0, 10)) && (!protection.length || protection.includes(event.kind)))
    if (protection.length && !events.length && !item.protection.some(kind => protection.includes(kind))) continue
    // An earlier policy may have protected this object before it left the current selection.
    const ids = new Set(item.policyIds)
    for (const event of events) if (event.policyId) ids.add(event.policyId)
    rows.push({
      id: item.id, name: item.name, type: item.type, objectRef: item.region || 'Unknown', href,
      complete: mode === 'points' ? item.pointsComplete : item.tasksComplete,
      jobs: Array.from(ids, id => ({ id, name: names.get(id) ?? 'Unknown job' })),
      events: events.map(event => scopedEvent(event, mode, item.id, names)),
    })
  }
  return {
    platform: 'vbazure', mode, days, rows, asOf: inventory.asOf,
    inventoryComplete: !inventory.warnings.some(message => message.includes('inventory is incomplete')),
    warnings: inventory.warnings,
  }
}

export function azureAtlasPage(snapshot: InspectionSnapshot, filters: AtlasFilters, offset: number, limit: number) {
  if (snapshot.mode !== 'points' || !filters.pointState.length) return selectInspection(snapshot, filters, offset, limit)
  // Point status is a row filter. Evaluate after policy selection, before pagination.
  const scoped = selectInspection(snapshot, filters, 0, snapshot.rows.length)
  const matches = scoped.rows.filter(row => filters.pointState.some(state => {
    if (state === 'unknown') return !row.complete
    if (state === 'empty') return row.complete && !row.events.some(event => event.status === 'retained')
    return row.events.some(event => event.status === state)
  }))
  const rows = matches.slice(offset, offset + limit)
  const next = offset + rows.length
  return { ...scoped, rows, total: matches.length, offset, nextOffset: next < matches.length ? next : null }
}
