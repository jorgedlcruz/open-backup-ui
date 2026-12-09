// Open Backup UI v1.5.0
import { z } from 'zod'
import { readOperationsCollection } from '../operations/load'
import type { Collection } from '../operations/model'
import { TopologyRequestError } from '../topology/load'

type Reader = (path: string) => Promise<unknown>
type Record = { id: string; creationTime?: string | null }
const integer = z.number().int().nonnegative()
const metadata = z.object({ total: integer.optional(), skip: integer.optional(), count: integer.optional(), limit: integer.optional() })
const concurrency = 3
const pageBudget = 100

function timestamp(row: Record) {
  return Date.parse(row.creationTime || '')
}

function ordered(rows: Record[]) {
  return rows.every((row, i) => Number.isFinite(timestamp(row)) && (!i || timestamp(rows[i - 1]) >= timestamp(row)))
}

function throwIfCancelled(signal: AbortSignal) {
  if (signal.aborted && signal.reason?.name !== 'TimeoutError') signal.throwIfAborted()
}

// A fixed creation-time window and an echoed cursor let us read independent offsets.
// Older endpoints without that contract retain the existing sequential pagination.
export async function readInspectionHistory<T extends Record>(read: Reader, path: string, schema: z.ZodType<T>,
  signal: AbortSignal, max = 60_000, limit = 1000): Promise<Collection<T>> {
  const base = new URL(path, 'https://vbr.invalid')
  const firstSize = Math.min(limit, max)
  const pageSchema = z.object({ data: z.array(schema), pagination: metadata.optional() })
  function pagePath(offset: number, size: number) {
    const url = new URL(base)
    url.searchParams.set('skip', String(offset))
    url.searchParams.set('limit', String(size))
    return url.pathname + url.search
  }
  signal.throwIfAborted()
  const raw = await read(pagePath(0, firstSize))
  const first = pageSchema.parse(raw)
  const meta = first.pagination
  const total = meta?.total
  const width = Math.min(firstSize, meta?.limit || firstSize)
  const boundedOrder = base.searchParams.get('orderColumn') === 'CreationTime' &&
    base.searchParams.get('orderAsc') === 'false' && base.searchParams.has('createdAfterFilter') && base.searchParams.has('createdBeforeFilter')
  const stable = boundedOrder && meta?.skip === 0 && meta.count === first.data.length &&
    total !== undefined && first.data.length === Math.min(total, width) && ordered(first.data)
  if (!stable || total === undefined) {
    let firstRead = true
    return readOperationsCollection(async url => {
      throwIfCancelled(signal)
      if (firstRead) { firstRead = false; return raw }
      signal.throwIfAborted()
      return read(url)
    }, path, schema, max, undefined, error => {
      throwIfCancelled(signal)
      return !(error instanceof TopologyRequestError && [401, 403].includes(error.status))
    }, limit)
  }

  const end = Math.min(total, max, width * pageBudget)
  const pages = new Map<number, T[]>([[0, first.data]])
  let next = width
  let complete = end === total
  let changed = false
  let stopped = false
  async function loadPage() {
    while (!stopped && !signal.aborted && next < end) {
      const offset = next, size = Math.min(width, end - offset)
      next += width
      try {
        const page = pageSchema.parse(await read(pagePath(offset, size)))
        if (!page.pagination || page.pagination.total !== total) {
          changed = true
          stopped = true
          return
        }
        if (page.pagination.skip !== offset || page.pagination.count !== page.data.length || page.data.length !== size || !ordered(page.data)) {
          complete = false
          stopped = true
          return
        }
        pages.set(offset, page.data)
      } catch (error) {
        stopped = true
        if (error instanceof TopologyRequestError && [401, 403].includes(error.status)) throw error
        throwIfCancelled(signal)
        complete = false
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.ceil(Math.max(0, end - width) / width)) }, loadPage))
  throwIfCancelled(signal)
  // A changed total invalidates offsets from different observations. The first page is
  // still evidence from one read. Disjoint, independently verified pages may otherwise
  // survive a timeout or missing page, with the affected history marked incomplete.
  if (changed) return { data: [...new Map(first.data.map(row => [row.id, row])).values()], available: true, complete: false }
  const seen = new Map<string, T>()
  let previous = Infinity
  for (const offset of [...pages.keys()].sort((a, b) => a - b)) {
    const rows = pages.get(offset)!
    if (rows.length && timestamp(rows[0]) > previous) { complete = false; break }
    for (const row of rows) {
      if (seen.has(row.id)) complete = false
      else seen.set(row.id, row)
    }
    if (rows.length) previous = timestamp(rows[rows.length - 1])
  }
  return { data: [...seen.values()], available: true, complete: complete && seen.size === total }
}
