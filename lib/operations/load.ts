// Open Backup UI v1.4.0
import { z } from 'zod'
import { TopologyRequestError } from '../topology/load'
import { UnsupportedVbrRevision, type VbrRevision } from '../vbr/revision'
import { vbrRevisions } from '../vbr/version-response'
import { jobSchema, sessionSchema, repositorySchema, securitySchema, type Collection, type OperationsSnapshot, type Range } from './model'

type Read = (path: string, revision?: VbrRevision) => Promise<unknown>

// Older contracts can return HTTP 200 while omitting endpoint and platform
// backup sessions. Negotiate on this read so roles without serverInfo can use it.
function sessionReader(read: Read): Read {
  let index = 0
  return async path => {
    for (;;) {
      try { return await read(path, vbrRevisions[index]) }
      catch (error) {
        if (!(error instanceof UnsupportedVbrRevision) || index === vbrRevisions.length - 1) throw error
        index++
      }
    }
  }
}

function interruptedSessionRead(error: unknown) {
  if (error instanceof TopologyRequestError) return [408, 429, 500, 502, 503, 504].includes(error.status)
  // Fetch rejects with TypeError on a network failure or a truncated response body.
  return error instanceof TypeError || (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name))
}

// Preserve existing filters on every page, deduplicate IDs and report bounded/partial reads.
export async function readOperationsCollection<T extends { id: string }>(read: Read, path: string, schema: z.ZodType<T>, max = 5000, identity: (item: T) => string = item => item.id, retainPartialPages: boolean | ((error: unknown) => boolean) = false): Promise<Collection<T>> {
  const items = new Map<string, T>()
  let skip = 0
  const limit = 200
  const result = (complete: boolean) => ({data: [...items.values()], available: true, complete})
  const pageSchema = z.object({
    data: z.array(schema),
    pagination: z.object({
      total: z.number().int().nonnegative().optional(), count: z.number().int().nonnegative().optional(),
      skip: z.number().int().nonnegative().optional(), limit: z.number().int().nonnegative().optional(),
    }).optional(),
  })
  for (let page = 0; page < 100; page++) {
    const url = new URL(path, 'https://vbr.invalid')
    const requested = Math.min(limit, max - items.size)
    url.searchParams.set('skip', String(skip))
    url.searchParams.set('limit', String(requested))
    let response: z.infer<typeof pageSchema>
    try {
      response = pageSchema.parse(await read(url.pathname + url.search))
    } catch (error) {
      const retain = typeof retainPartialPages === 'function' ? retainPartialPages(error) : retainPartialPages
      if (!retain || !items.size || (error instanceof TopologyRequestError && [401,403].includes(error.status))) throw error
      return result(false)
    }
    const meta = response.pagination
    if ((meta?.skip !== undefined && meta.skip !== skip) || (meta?.count !== undefined && meta.count !== response.data.length)) return result(false)
    const before = items.size
    for (const item of response.data) if (items.size < max) items.set(identity(item), item)
    skip += response.data.length
    const total = meta?.total
    if (response.data.length > requested || items.size - before !== response.data.length) return result(false)
    if (total !== undefined && skip >= total) return result(items.size === total)
    if (!response.data.length) return result(total === undefined || skip >= total)
    if (total === undefined && response.data.length < (meta?.limit || requested)) return result(true)
    if (items.size >= max) return result(false)
  }
  return { data: [...items.values()], available: true, complete: false }
}

export async function loadOperations(read: Read, sourceName: string, range: Range, now = new Date()): Promise<OperationsSnapshot> {
  const warnings: string[] = []
  const from = new Date(now.getTime() - (range === '24h' ? 1 : range === '7d' ? 7 : 30) * 86400000).toISOString()
  async function section<T>(label: string, work: Promise<Collection<T>>): Promise<Collection<T>> {
    try {
      const result = await work
      if (!result.complete) warnings.push(`${label}: partial collection. Counts describe loaded records only.`)
      return result
    } catch (error) {
      if (error instanceof TopologyRequestError && error.status === 401) throw error
      const reason = error instanceof z.ZodError ? 'The response did not match the expected API fields.'
        : error instanceof TopologyRequestError ? error.message : 'Check the source connection and retry.'
      warnings.push(`${label} unavailable. ${reason}`)
      return { data: [], available: false, complete: false }
    }
  }
  const [jobs, sessions, repositories, security] = await Promise.all([
    section('Jobs', readOperationsCollection(read, '/api/v1/jobs/states', jobSchema)),
    section('Session history', readOperationsCollection(sessionReader(read), `/api/v1/sessions?orderColumn=CreationTime&orderAsc=false&createdAfterFilter=${encodeURIComponent(from)}&createdBeforeFilter=${encodeURIComponent(now.toISOString())}`, sessionSchema, 4000, undefined, interruptedSessionRead)),
    section('Repositories', readOperationsCollection(read, '/api/v1/backupInfrastructure/repositories/states', repositorySchema)),
    section('Security checks', read('/api/v1/securityAnalyzer/bestPractices').then(value => ({
      data: z.object({ items: z.array(securitySchema) }).parse(value).items, available: true, complete: true,
    }))),
  ])
  if (![jobs, sessions, repositories, security].some(section => section.available)) {
    throw new TopologyRequestError('VBR returned no usable operations data. Check the connection and permissions, then retry.', 502)
  }
  return { sourceName, fetchedAt: now.toISOString(), from, range, jobs, sessions, repositories, security, warnings }
}
