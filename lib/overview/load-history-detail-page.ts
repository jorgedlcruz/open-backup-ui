// Open Backup UI v1.4.0
import { historyWindow, type HistoryDays, type HistoryMode } from './history'
import type { HistoryDetailPage } from './history-detail-pages'
import type { VbrHistoryEligibility } from './vbr-history-eligibility'
import { checkVbrHistoryPage, classifyVbrHistory, vbrHistoryPageSchema, vbrHistoryPath } from './load-history'

// Keep each browser request bounded independently of the selected history range.
export async function loadHistoryDetailPage(read: (path: string) => Promise<unknown>, mode: HistoryMode,
  days: HistoryDays, now: Date, offset: number, parent?: string, day?: string, eligibility?: VbrHistoryEligibility, ownerIndex?: number): Promise<HistoryDetailPage> {
  const window = historyWindow(days, now, day)
  const result: HistoryDetailPage = { rows:[], warnings:[], complete:true, available:true, asOf:now.toISOString(), page:{ids:[],next:null} }
  if (window.end < window.start) return result
  const path = new URL(vbrHistoryPath(mode, window, parent), 'https://vbr.invalid')
  const owners = mode === 'jobs' && ownerIndex !== undefined && eligibility ? [...eligibility.jobIds].sort() : undefined
  const owner = owners?.[ownerIndex ?? 0]
  if (ownerIndex !== undefined && !owner) throw new Error('Invalid VBR job cursor.')
  if (owner) path.searchParams.set('jobIdFilter', owner)
  const ids = new Set<string>()
  const warnings = new Set<string>()
  const limit = 200
  const start = Date.now()
  let total: number | undefined, finished = false, valid = true
  for (let page = 0; page < 4; page++) {
    const skip = offset + ids.size
    path.searchParams.set('skip', String(skip))
    path.searchParams.set('limit', String(limit))
    const response = vbrHistoryPageSchema.parse(await read(path.pathname + path.search))
    const coverage = checkVbrHistoryPage(response, skip, total, ids, limit)
    if (!coverage) {
      warnings.add('VBR session history is partial. Counts cover the loaded records only.')
      result.complete = false
      valid = false
      finished = true
      break
    }
    const data = owner ? response.data.filter(row => row.jobId === owner) : response.data
    const classified = classifyVbrHistory({ data, available:true, complete:true }, mode, window, now, parent, day, eligibility)
    for (const row of response.data) ids.add(row.id)
    result.rows.push(...classified.rows)
    classified.warnings.forEach(warning => warnings.add(warning))
    result.complete &&= classified.complete
    total = coverage.total
    finished = coverage.finished
    if (finished || Date.now() - start >= 4000) break
  }
  result.warnings = [...warnings]
  result.page = {ids:[...ids], next:finished ? null : offset + ids.size, total}
  if (finished && valid && owners && ownerIndex !== undefined && ownerIndex+1 < owners.length) {
    result.page.next = 0
    result.page.nextOwner = ownerIndex+1
  }
  return result
}
