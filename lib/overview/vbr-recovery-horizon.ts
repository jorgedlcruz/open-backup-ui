// Open Backup UI v1.5.0
import { z } from 'zod'
import { validId } from '../investigation/model'
import { rowsFrom, type Snapshot } from '../protected-data/model'
import { TopologyRequestError } from '../topology/load'
import { protectedVbrKinds, vbrKind } from './inventory'
import type { HorizonWorkload, RecoveryHorizon } from './recovery-horizon'

const pageSchema = z.object({
  data: z.array(z.object({ id: z.string(), backupId: z.string(), creationTime: z.string() })),
  pagination: z.object({
    total: z.number().int().nonnegative().optional(), count: z.number().int().nonnegative().optional(),
    skip: z.number().int().nonnegative().optional(),
  }).optional(),
})

type Read = (path: string) => Promise<unknown>
type Match = Pick<HorizonWorkload, 'status' | 'point'>

async function closestPoint(read: Read, workload: HorizonWorkload, through: number): Promise<Match> {
  // VBR sorts and filters across every copy of this backup object. The first
  // eligible result is authoritative even when older matching records have more pages.
  const query = new URLSearchParams({
    orderColumn: 'CreationTime', orderAsc: 'false', skip: '0', limit: '2',
    createdBeforeFilter: new Date(through + 1).toISOString(),
  })
  const page = pageSchema.parse(await read('/api/v1/backupObjects/' + encodeURIComponent(workload.id) + '/restorePoints?' + query))
  const { data, pagination } = page
  if (data.length > 2 || (pagination?.skip ?? 0) !== 0 || (pagination?.count ?? data.length) !== data.length ||
    (pagination?.total !== undefined && pagination.total < data.length)) return { status: 'unknown' }
  if (!data.length) return { status: pagination?.total ? 'unknown' : 'none' }
  const times = data.map(point => Date.parse(point.creationTime))
  if (times.some((time, i) => !Number.isFinite(time) || !/(?:Z|[+-]\d\d:\d\d)$/i.test(data[i].creationTime) ||
    (i > 0 && time > times[i - 1]))) return { status: 'unknown' }
  const index = times.findIndex(time => time <= through)
  if (index < 0) return { status: 'unknown' }
  const point = data[index]
  if (!validId(point.id) || !validId(point.backupId)) return { status: 'unknown' }
  const target = new URLSearchParams({ objectId: workload.id, backupId: point.backupId, pointId: point.id, name: workload.name })
  return { status: 'found', point: { id: point.id, at: point.creationTime, href: '/vbr/protected-data/restore-points?' + target } }
}

export async function loadVbrRecoveryHorizon(snapshot: Snapshot, through: string, read: Read,
  signal: AbortSignal, budget: AbortSignal): Promise<RecoveryHorizon> {
  const inventory = rowsFrom(snapshot)
  const kinds = protectedVbrKinds(inventory)
  const workloads = new Map<string, HorizonWorkload>()
  for (const { object, name } of inventory) {
    if (workloads.has(object.id)) continue
    workloads.set(object.id, { id: object.id, name, source: 'vbr',
      category: (kinds.get(object.id) ?? vbrKind(object)).category, status: 'unknown' })
  }
  const rows = [...workloads.values()]
  const cutoff = Date.parse(through)
  let cursor = 0
  async function worker() {
    while (cursor < rows.length && !budget.aborted) {
      signal.throwIfAborted()
      const row = rows[cursor++]
      try {
        Object.assign(row, await closestPoint(read, row, cutoff))
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof TopologyRequestError && [401, 403].includes(error.status)) throw error
        // An expired object or unreadable collection leaves only this workload unknown.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(rows.length, 4) }, worker))
  signal.throwIfAborted()
  const warnings: string[] = []
  if (!snapshot.objectsComplete || snapshot.previousInventoryAt) warnings.push('horizon.vbr.inventoryPartial')
  if (rows.some(row => row.status === 'unknown')) warnings.push('horizon.vbr.pointsUnknown')
  return { rows, complete: warnings.length === 0, warnings }
}
