// Open Backup UI v1.4.0
import { readOperationsCollection } from '../operations/load'
import type { Collection } from '../operations/model'
import { TopologyRequestError } from '../topology/load'
import { pointSchema } from './cached-collection'
import type { RestorePoint } from './model'

// The grid normally shows up to 5,000 points. Keep an older linked point in that
// window only after verifying it still belongs to the selected object and backup.
export async function includePinnedPoint(page: Collection<RestorePoint>, read: (path: string) => Promise<unknown>,
  objectId: string, backupId: string, pointId: string): Promise<Collection<RestorePoint>> {
  const matches = (point: RestorePoint) => point.id.toLowerCase() === pointId.toLowerCase() &&
    point.backupId.toLowerCase() === backupId.toLowerCase()
  const index = page.data.findIndex(matches)
  if (index >= 0 && index < 5000) return page
  let pinned = index >= 0 ? page.data[index] : undefined
  if (!pinned && !page.complete) {
    try {
      const point = pointSchema.parse(await read('/api/v1/restorePoints/' + encodeURIComponent(pointId)))
      if (!matches(point)) return page
      const time = Date.parse(point.creationTime || '')
      if (!Number.isFinite(time)) return page
      const query = new URLSearchParams({ backupIdFilter: backupId,
        createdAfterFilter: new Date(time - 1).toISOString(), createdBeforeFilter: new Date(time + 1).toISOString() })
      const member = await readOperationsCollection(read, '/api/v1/backupObjects/' + encodeURIComponent(objectId) +
        '/restorePoints?' + query, pointSchema, 5000)
      pinned = member.data.find(matches)
    } catch (error) {
      if (!(error instanceof TopologyRequestError && error.status === 404)) throw error
    }
  }
  if (!pinned) return page
  return { ...page, data: [pinned, ...page.data.slice(0, 4999)], complete: false }
}
