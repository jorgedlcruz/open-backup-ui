// Open Backup UI v1.5.0
// Presentation-only examples for the Lens picker. Never used for navigation or reporting.
import type { ForecastPreview } from '@/lib/lens/forecast-preview'

const activity = [8, 13, 11, 7, 16, 14, 10, 13, 18, 12, 15, 11].map((success, index) => ({
  Success: success, Warning: index === 3 ? 2 : 0, Failed: index === 8 ? 1 : 0,
}))
const success = activity.reduce((total, bucket) => total + bucket.Success, 0)
export const exampleOverview = {
  summary: { completed: success + 3, success, warning: 2, failed: 1, percent: 100 * success / (success + 3) },
  activity, partial: false,
}
export const exampleOperations = { attention: 5, failed: 2, warning: 3, active: 6, partial: false }
export const exampleCapacity = {
  atRisk: 1, total: 3, rows: [
    { id: 'a', name: 'Repository A', used: 94, risk: 'Critical' },
    { id: 'b', name: 'Repository B', used: 71, risk: 'Healthy' },
    { id: 'c', name: 'Repository C', used: 53, risk: 'Healthy' },
  ],
}

const start = Date.UTC(2025, 0, 1)
const day = 86_400_000
const unit = 1024 ** 4
const history = [2.1, 2.4, 2.35, 2.7, 2.75, 2.66, 2.95].map((value, index) => ({
  at: start + index * 5 * day, bytes: value * unit,
}))
const future = [2.95, 3.12, 3.26, 3.42, 3.57, 3.73, 3.9].map((value, index) => ({
  at: start + (30 + index * 5) * day, bytes: value * unit,
}))
export const exampleForecast: ForecastPreview = {
  repositoryId: '', name: 'Repository A', mode: 'capacity', fetchedAt: new Date(start + 30 * day).toISOString(),
  current: history[history.length - 1].bytes, projected: future[future.length - 1].bytes, history, future,
  partial: false, refreshing: false, stale: false,
}
