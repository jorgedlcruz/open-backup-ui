// Open Backup UI v1.6.0
import { inspectionDates } from '../protection-inspection/model'
import { costTotalsByCurrency } from './costs'
import { regionAnchor } from './cost-regions'
import { readinessRows, targetHours } from './readiness'
import type { AzureLensInputs } from './service'
import type { AzureLens } from './navigation'

type Summary = {
  overview: { sessions: number; days: number[][] }
  atlas: { objects: number; rows: ('retained' | 'failed' | 'unknown' | 'empty')[][] }
  sla: { met: number; missed: number; days: number }
  readiness: { ready: number; stale: number; missing: number; review: number }
  costs: { total: number; currency: string; points: {x: number; y: number; total: number}[] }
  workers: { total?: number; running?: number; used?: number; deployed?: number }
}
export type AzureLensSamples = { [K in AzureLens]: Summary[K] }
export type AzureLensPreviews = { [K in AzureLens]?: Summary[K] & { asOf: string; partial: boolean } }

// Return only the numbers and positions needed for the miniatures. Keep example
// data out of the API, including when an appliance reports zero objects or runs.
export function azureLensPreviews({inventory, costs, sla, workers}: AzureLensInputs) {
  const result: AzureLensPreviews = {}
  if (inventory) {
    const {asOf, objects, sessions, overview} = inventory
    const stamp = {asOf, partial: inventory.warnings.length > 0}
    const dates = inspectionDates(asOf, 7)
    const days = dates.map(() => [0, 0, 0, 0, 0])
    const index = {success:0, warning:1, failed:2, running:3, other:4}
    let count = 0
    for (const session of sessions) {
      const day = dates.indexOf(session.at.slice(0, 10))
      if (day < 0) continue
      days[day][index[session.status]]++
      count++
    }
    result.overview = {...stamp, sessions:count, days}
    result.atlas = {...stamp, objects:objects.length, rows:objects.slice(0, 3).map(item =>
      dates.map(date => {
        const points = item.points.filter(point => point.at.startsWith(date))
        if (points.some(point => point.status === 'failed')) return 'failed'
        return points.length ? 'retained' : item.pointsComplete ? 'empty' : 'unknown'
      }))}
    const readings = readinessRows(inventory, targetHours(null))
    const ready = readings.filter(r => r.finding === 'ready').length
    const stale = readings.filter(r => r.finding === 'stale').length
    const missing = readings.filter(r => r.finding === 'missing' || r.finding === 'corrupted').length
    result.readiness = {...stamp, ready, stale, missing, review:readings.length - ready - stale - missing}
    if (overview.workers) {
      const {total, running, used, deployed} = overview.workers
      if ([total, running, used, deployed].some(n => n != null)) result.workers = {...stamp, total, running, used, deployed}
    }
  }
  if (workers) {
    const {complete, statistics, warnings} = workers.data
    result.workers = {
      asOf:workers.asOf, partial:!!warnings.length || !complete.workers,
      total:complete.workers ? workers.data.workers.length : undefined,
      running:statistics.running, used:statistics.used, deployed:statistics.deployed,
    }
  }
  if (sla) {
    const periods = sla.schedules.flatMap(row => row.periods)
    result.sla = {asOf:sla.asOf, partial:!!sla.warnings.length, days:sla.dates.length,
      met:periods.filter(p => p.status === 'MetSla').length, missed:periods.filter(p => p.status === 'MissedSla').length}
  }
  if (costs) {
    // Match Overview's first priced currency. Never add different currencies.
    const unit = costTotalsByCurrency(costs.data).find(value => value.total !== null)
    if (unit?.total != null) {
      const partial = !!costs.data.warnings?.length || costs.data.estimates.some(policy =>
        policy.enabled && (policy.issue || policy.rows.some(row => row.total === null)))
      result.costs = {asOf:costs.asOf, partial, total:unit.total, currency:unit.currency,
        points:unit.regions.flatMap(region => {
          const point = regionAnchor(region.name)
          return point ? [{...point, total:region.total}] : []
        })}
    }
  }
  return result
}
