// Open Backup UI v1.6.0
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { summarizePrediction, type DailyCostSnapshot } from '../vbazure/cost-history'
import { costKeys, type AzureCosts } from '../vbazure/costs'
import { replaceFile } from './atomic-file'
import { withFileLease } from './file-lease'

const amount = z.number().finite().nonnegative()
const snapshotSchema = z.object({
  date: z.iso.date(), capturedAt: z.iso.datetime(), complete: z.boolean(),
  unpricedPolicies: z.number().int().nonnegative(),
  rows: z.array(z.object({
    policyId: z.string().min(1), policyName: z.string(), region: z.string(),
    currency: z.string().regex(/^[A-Z]{3}$/), total: amount,
    objectCount: z.number().int().positive(),
    costs: z.partialRecord(z.enum(costKeys), amount.nullable()),
  })),
})

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT'
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
const retryInterval = 60 * 60_000
export type CaptureState = 'ready' | 'partial' | 'empty' | 'busy' | 'failed'

/** One file per UTC day. Readers see either the old observation or a fully written replacement. */
export class AzureCostHistoryStore {
  private attempts = new Map<string, { at: number; state: CaptureState }>()
  private collecting = new Map<string, Promise<CaptureState>>()

  constructor(private root = path.join(process.cwd(), 'data', 'azure-cost-history'), private now = Date.now) {}

  private folder(scope: string) {
    if (!/^[a-f0-9]{64}$/.test(scope)) throw Error('Invalid Azure history scope')
    return path.join(this.root, scope)
  }

  private async read(scope: string, date: string) {
    try {
      const raw = await fs.readFile(path.join(this.folder(scope), date + '.json'), 'utf8')
      const sample = snapshotSchema.parse(JSON.parse(raw))
      if (sample.date !== date || !sample.capturedAt.startsWith(date + 'T')) throw Error('Invalid observation date')
      return sample
    } catch (error) {
      if (missing(error)) return null
      throw error
    }
  }

  async list(scope: string, days: number) {
    const now = this.now()
    const from = day(now - (days - 1) * 86_400_000)
    const until = day(now)
    const snapshots: DailyCostSnapshot[] = []
    let files: string[]
    try { files = await fs.readdir(this.folder(scope)) }
    catch (error) {
      if (!missing(error)) throw error
      return { snapshots, unreadable: 0 }
    }
    const dates = files.filter(file => /^\d{4}-\d\d-\d\d\.json$/.test(file))
      .map(file => file.slice(0, 10)).filter(date => date >= from && date <= until).sort()
    let unreadable = 0
    for (let start = 0; start < dates.length; start += 12) {
      const batch = await Promise.allSettled(dates.slice(start, start + 12).map(date => this.read(scope, date)))
      for (const item of batch) {
        if (item.status === 'fulfilled' && item.value) snapshots.push(item.value)
        else unreadable++
      }
    }
    return { snapshots, unreadable }
  }

  capture(scope: string, predict: () => Promise<AzureCosts>, refresh = false): Promise<CaptureState> {
    const today = day(this.now())
    const active = this.collecting.get(scope)
    if (active) return active
    const last = this.attempts.get(scope)
    if (last && !refresh && day(last.at) === today &&
        (last.state === 'ready' || this.now() - last.at < retryInterval)) return Promise.resolve(last.state)

    const promise = this.collect(scope, today, predict, refresh)
      .then(state => {
        if (state !== 'busy' && day(this.now()) === today) this.attempts.set(scope, { at: this.now(), state })
        return state
      }).finally(() => this.collecting.delete(scope))
    this.collecting.set(scope, promise)
    return promise
  }

  private async collect(scope: string, date: string, predict: () => Promise<AzureCosts>, refresh: boolean): Promise<CaptureState> {
    const folder = this.folder(scope)
    const file = path.join(folder, date + '.json')
    const due = (sample: DailyCostSnapshot | null) =>
      !sample || (!sample.complete && (refresh || this.now() - Date.parse(sample.capturedAt) >= retryInterval))
    const previous = await this.read(scope, date)
    if (previous && !due(previous)) return previous.complete ? 'ready' : 'partial'
    // Multiple Node processes may share data/. Recheck after acquiring the lease.
    const result = await withFileLease<CaptureState>(file + '.lock', 12 * 60_000, async () => {
      const existing = await this.read(scope, date)
      if (existing && !due(existing)) return existing.complete ? 'ready' : 'partial'
      let data: AzureCosts
      try { data = await predict() } catch { return 'failed' }
      const next = summarizePrediction(data, new Date(this.now()).toISOString())
      // Never assign yesterday's quote to today, or turn an unavailable estimate into a zero.
      if (next.date !== date) return 'failed'
      if (!next.rows.length) return next.complete ? 'empty' : 'failed'
      if (existing && !next.complete &&
          (next.unpricedPolicies > existing.unpricedPolicies || next.rows.length < existing.rows.length)) return 'partial'
      const temp = file + '.' + randomUUID() + '.tmp'
      try {
        await fs.writeFile(temp, JSON.stringify(snapshotSchema.parse(next)), { flag: 'wx', mode: 0o600 })
        await replaceFile(temp, file)
      } finally { await fs.rm(temp, { force: true }) }
      return next.complete ? 'ready' : 'partial'
    })
    return result ?? 'busy'
  }
}
