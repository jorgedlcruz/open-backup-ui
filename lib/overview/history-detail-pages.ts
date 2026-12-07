// Open Backup UI v1.4.0
import type { HistoryResult } from './history'

export type HistoryDetailPage = HistoryResult & {
  page: { ids: string[]; next: number | null; total?: number; nextOwner?: number; preparing?: boolean }
}

const partial = 'VBR session history is partial. Counts cover the loaded records only.'

// The first response pins the observation for direct links without a dashboard
// timestamp. Validate native IDs before counting the classified protection rows.
export async function* historyDetailBatches(
  read: (offset: number, asOf?: string, owner?: number) => Promise<HistoryDetailPage>,
  signal: AbortSignal,
  firstOwner?: number,
): AsyncGenerator<HistoryResult,HistoryResult> {
  const seen = new Set<string>()
  const rows: HistoryResult['rows'] = []
  const warnings = new Set<string>()
  let complete = true
  let owner = firstOwner
  let asOf: string | undefined, total: number | undefined
  const result = (finished: boolean): HistoryResult => ({
    rows: rows.slice(), available: true, complete: finished && complete, asOf,
    warnings: [...warnings, ...(!finished && !warnings.has(partial) ? [partial] : [])],
  })
  for (;;) {
    signal.throwIfAborted()
    const offset = seen.size
    let response: HistoryDetailPage
    try {
      response = await read(offset, asOf, owner)
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : undefined
      const access = error && typeof error === 'object' && 'kind' in error && error.kind === 'access'
      if (signal.aborted || (!seen.size && !rows.length) || access || status === 401 || status === 403) throw error
      return result(false)
    }
    signal.throwIfAborted()
    const { page } = response
    if (!response.asOf || (asOf && asOf !== response.asOf)) return result(false)
    asOf = response.asOf
    if (page.preparing) {
      if (page.next !== offset || page.ids.length || response.rows.length) return result(false)
      continue
    }
    if (!response.available) {
      response.warnings.forEach(warning => warnings.add(warning))
      return {...result(false), available: seen.size > 0 || rows.length > 0}
    }
    const nextOwner = page.nextOwner !== undefined
    if ((total !== undefined && page.total !== undefined && total !== page.total) ||
        (nextOwner ? owner === undefined || page.nextOwner !== owner + 1 || page.next !== 0 :
          page.next !== null && (!page.ids.length || page.next !== offset + page.ids.length)) ||
        page.ids.some(id => seen.has(id)) || new Set(page.ids).size !== page.ids.length) return result(false)
    total ??= page.total
    page.ids.forEach(id => seen.add(id))
    for (const row of response.rows) rows.push(row)
    response.warnings.forEach(warning => warnings.add(warning))
    complete &&= response.complete
    if (page.next === null) return result(total === undefined || seen.size === total)
    if (nextOwner) {
      if (total !== undefined && seen.size !== total) return result(false)
      owner = page.nextOwner
      total = undefined
      seen.clear()
    }
    yield {...result(true), complete: false}
  }
}

export async function collectHistoryDetailPages(
  read: (offset:number,asOf?:string,owner?:number)=>Promise<HistoryDetailPage>,
  signal:AbortSignal, onProgress:(result:HistoryResult)=>void, firstOwner?:number,
) {
  const batches=historyDetailBatches(read,signal,firstOwner)
  for (;;) {
    const batch=await batches.next()
    if(batch.done) return batch.value
    onProgress(batch.value)
  }
}
