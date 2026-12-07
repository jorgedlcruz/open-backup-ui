// Open Backup UI v1.4.0
import { z } from 'zod'
import { validId } from '../investigation/model'
import { collection, VbmRequestError, type Reader } from '../vbm-dashboard/load'
import { objectPointQuery } from '../vbm-protected/load'
import { name, objectKey, objectSchema, pointKey, pointSchema, restoreHref, types, type ProtectedObject } from '../vbm-protected/model'
import type { HorizonWorkload, RecoveryHorizon } from './recovery-horizon'

const pageSize = 32
const pageSchema = z.object({
  results: z.array(pointSchema), offset: z.coerce.number().int().nonnegative().optional(),
  limit: z.coerce.number().int().positive().optional(), totalCount: z.coerce.number().int().nonnegative().optional(),
  _links: z.object({ next: z.object({ href: z.string() }).nullish() }).optional(),
})

async function lookup(read: Reader, object: ProtectedObject, through: string): Promise<Pick<HorizonWorkload,'status'|'point'>> {
  const organizationId = object.organizationId || object.backedUpOrganizationId?.split(':')[0]
  if (!validId(organizationId)) return { status: 'unknown' }
  const cutoff = Date.parse(through)
  const query = objectPointQuery(object.type, object.id, organizationId)
  // VB365 documents 'to' as exclusive. Also check the returned instant so inclusive server builds agree.
  query.set('to', new Date(cutoff + 1).toISOString())
  query.set('limit', String(pageSize))
  const seen = new Set<string>()
  let offset = 0
  let previous = Infinity
  try {
    while (offset < 5000) {
      query.set('offset', String(offset))
      const page = pageSchema.parse(await read('/v8/RestorePoints?' + query))
      if ((page.offset !== undefined && page.offset !== offset) || page.results.length > pageSize) return { status: 'unknown' }
      if (page.totalCount !== undefined && page.totalCount < offset + page.results.length) return { status: 'unknown' }
      let candidate: typeof page.results[number] | undefined
      let uncertainSince = -Infinity
      for (const point of page.results) {
        const key = pointKey(point)
        if (seen.has(key) || (point.organizationId && point.organizationId.toLowerCase() !== organizationId.toLowerCase())) return { status: 'unknown' }
        seen.add(key)
        if (point.isDeleted === true) continue
        const stamp = Date.parse(point.backupTime || '')
        if (!Number.isFinite(stamp) || stamp > previous) return { status: 'unknown' }
        previous = stamp
        if (stamp > cutoff) continue
        if (point.isDeleted == null) uncertainSince = Math.max(uncertainSince, stamp)
        else candidate ??= point
      }
      // The first retained result in descending backup time is the closest, regardless of older pages.
      if (candidate && uncertainSince <= Date.parse(candidate.backupTime!)) {
        const params = new URLSearchParams({ point: candidate.id, at: candidate.backupTime!, organizationId })
        if (candidate.repositoryId) params.set('repositoryId', candidate.repositoryId)
        return { status: 'found', point: { id: candidate.id, at: candidate.backupTime!, href: restoreHref(object) + '&' + params } }
      }
      if (uncertainSince > -Infinity) return { status: 'unknown' }
      offset += page.results.length
      if (page.totalCount !== undefined && offset === page.totalCount && !page._links?.next) return { status: 'none' }
      if (!page.results.length || (!page._links?.next && page.totalCount === undefined && page.results.length < (page.limit ?? pageSize))) {
        return { status: (page._links?.next || (page.totalCount !== undefined && offset !== page.totalCount)) ? 'unknown' : 'none' }
      }
    }
  } catch (error) {
    if (error instanceof VbmRequestError && error.status === 401) throw error
  }
  return { status: 'unknown' }
}

export async function loadVbmRecoveryHorizon(read: Reader, through: string): Promise<RecoveryHorizon> {
  const lists = await Promise.all(types.map(type =>
    collection(read, '/v8/Protected' + type + 's', objectSchema, row => objectKey({ ...row, type }))))
  const objects = lists.flatMap((list, index) => list.data.map(row => ({ ...row, type: types[index] })))
  const rows = new Array<HorizonWorkload>(objects.length)
  let cursor = 0
  async function worker() {
    while (cursor < objects.length) {
      const index = cursor++
      const object = objects[index]
      rows[index] = { id: objectKey(object), source: 'vbm', category: 'vbm-' + object.type,
        name: name(object), ...await lookup(read, object, through) }
    }
  }
  await Promise.all(Array.from({length: Math.min(4, objects.length)}, worker))
  const warnings: string[] = []
  if (lists.some(list => !list.complete)) warnings.push('Some Microsoft 365 protected workloads could not be listed.')
  if (rows.some(row => row.status === 'unknown')) warnings.push('Microsoft 365 could not confirm the closest restore point for some workloads.')
  return { rows, complete: warnings.length === 0, warnings }
}
