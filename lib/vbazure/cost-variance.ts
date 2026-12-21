// Open Backup UI v1.6.0
import type { DailyCostSnapshot } from './cost-history'

type SpendDay = { date: string; currency: string; actual: number }
export type AzureCharge = SpendDay & { usd?: number; resourceId: string; location?: string }
export type AzureSpend = { from: string; to: string; resourceGroups: string[]; days: SpendDay[]; lines?: AzureCharge[] }
export type CostVariance = {
  currency: string
  total: number | null
  reportedDays: number
  latest?: string
  reason: 'subscription' | 'empty' | 'currency' | 'no-overlap' | 'unconfirmed' | 'partial' | null
  matchedDays: number
  actual: number | null
  estimate: number | null
  delta: number | null
  ratio: number | null
}

const incomplete = () => new Error('Azure returned incomplete cost data. No total was calculated.')
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function usageDate(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string') throw incomplete()
  const raw = String(value)
  if (!/^\d{8}$/.test(raw)) throw incomplete()
  const day = raw.slice(0, 4) + '-' + raw.slice(4, 6) + '-' + raw.slice(6)
  const time = Date.parse(day)
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== day) throw incomplete()
  return day
}

// Unattributed charges still contribute to the bill. A resource outside the
// requested scope invalidates the response, even if its group column matches.
function chargeResourceId(value: unknown, subscription: string, groups: Set<string>) {
  if (value == null) return ''
  if (typeof value !== 'string') throw incomplete()
  const id = value.trim().toLowerCase().replace(/\/$/, '')
  if (!id.startsWith('/subscriptions/')) return ''
  const parts = id.split('/')
  if (parts[2] !== subscription) throw incomplete()
  const grouped = parts[3] === 'resourcegroups'
  if (grouped && groups.size && !groups.has(parts[4])) throw incomplete()
  const provider = grouped ? 5 : 3
  if (parts[provider] !== 'providers' || parts.length < provider + 4 ||
    parts.slice(3).some(part => !part || part === '.' || part === '..' || /[?#]/.test(part))) return ''
  if (!grouped && groups.size) throw incomplete()
  return id
}

// Cost Management returns positional rows. Resolve by column name and reject a
// partial page rather than presenting the first page as the subscription bill.
export async function queryAzureSpend(subscriptionId: string, resourceGroups: string[],
  run: (path: string, body: unknown) => Promise<Record<string, unknown>>, now = new Date(), detailed = true): Promise<AzureSpend> {
  if (!uuid.test(subscriptionId) || resourceGroups.some(group => !/^[\p{L}\p{N}_.()-]{1,90}$/u.test(group) || group.endsWith('.'))) {
    throw new Error('Select a valid Azure subscription and resource groups.')
  }
  const to = now.toISOString().slice(0, 10)
  const from = to.slice(0, 8) + '01'
  const subscription = subscriptionId.toLowerCase()
  const scope = new Set(resourceGroups.map(group => group.toLowerCase()))
  const result = await run('/subscriptions/' + subscriptionId + '/providers/Microsoft.CostManagement/query?api-version=2025-03-01', {
    type: 'ActualCost', timeframe: 'MonthToDate',
    dataset: {
      granularity: 'Daily',
      aggregation: {
        totalCost: { name: 'PreTaxCost', function: 'Sum' },
        ...(detailed && { totalCostUSD: { name: 'CostUSD', function: 'Sum' } }),
      },
      ...(detailed && { grouping: [{ type: 'Dimension', name: 'ResourceId' }, { type: 'Dimension', name: 'ResourceLocation' }] }),
      ...(scope.size && { filter: { dimensions: { name: 'ResourceGroup', operator: 'In', values: resourceGroups } } }),
    },
  })
  const data = result.properties
  if (!isObject(data) || result.error || result.nextLink || result.partial || data.nextLink || data.error || data.partial ||
    !Array.isArray(data.columns) || !Array.isArray(data.rows)) throw incomplete()
  if (!data.rows.length && !data.columns.length) return { from, to, resourceGroups, days: [] }
  const names = data.columns.map(column => {
    if (!isObject(column) || typeof column.name !== 'string' || !column.name) throw incomplete()
    return column.name.toLowerCase()
  })
  const dateIndex = names.indexOf('usagedate'), currencyIndex = names.indexOf('currency')
  const costIndex = names.indexOf('pretaxcost'), groupIndex = names.indexOf('resourcegroup')
  const resourceIndex = names.indexOf('resourceid'), usdIndex = names.indexOf('costusd')
  const locationIndex = names.indexOf('resourcelocation')
  if (new Set(names).size !== names.length || Math.min(dateIndex, currencyIndex, costIndex) < 0) throw incomplete()
  const days = new Map<string, SpendDay>()
  const lines: AzureCharge[] | undefined = resourceIndex >= 0 ? [] : undefined
  for (const row of data.rows) {
    if (!Array.isArray(row) || row.length !== names.length) throw incomplete()
    const date = usageDate(row[dateIndex])
    const amount = row[costIndex], unit = row[currencyIndex], group = row[groupIndex]
    if (date < from || date > to || !Number.isFinite(amount) || (usdIndex >= 0 && !Number.isFinite(row[usdIndex])) ||
      typeof unit !== 'string' || !/^[a-z]{3}$/i.test(unit) ||
      (scope.size && groupIndex >= 0 && (typeof group !== 'string' || !scope.has(group.toLowerCase())))) throw incomplete()
    const currency = unit.toUpperCase()
    if (lines) lines.push({
      date, currency, actual: amount, resourceId: chargeResourceId(row[resourceIndex], subscription, scope),
      ...(usdIndex >= 0 && { usd: row[usdIndex] }),
      ...(typeof row[locationIndex] === 'string' && { location:row[locationIndex].trim() }),
    })
    const key = date + currency
    const actual = (days.get(key)?.actual ?? 0) + amount
    if (!Number.isFinite(actual)) throw incomplete()
    days.set(key, { date, currency, actual })
  }
  return { from, to, resourceGroups, ...(lines && { lines }), days: [...days.values()].sort((a, b) =>
    a.date.localeCompare(b.date) || a.currency.localeCompare(b.currency)) }
}

// Month-to-date spend includes every reported amount in this currency, even if
// the provider is still posting charges for today. Variance requires explicitly
// matched backup scopes and the same elapsed UTC days across all subscriptions.
export function comparePortfolio(spends: AzureSpend[], snapshots: DailyCostSnapshot[], currency: string,
  confirmed: boolean): CostVariance {
  currency = currency.toUpperCase()
  const reported = new Map<string, { amount: number; subscriptions: number }>()
  const first = spends[0]
  let mixed = false, partial = false
  for (const spend of spends) {
    if (!spend.days.length || spend.from !== first.from || spend.to !== first.to) partial = true
    const dates = new Set<string>()
    for (const day of spend.days) {
      if (day.currency !== currency) { mixed = true; continue }
      if (!Number.isFinite(day.actual) || dates.has(day.date)) throw incomplete()
      dates.add(day.date)
      const sum = reported.get(day.date) ?? { amount: 0, subscriptions: 0 }
      sum.amount += day.actual
      sum.subscriptions++
      reported.set(day.date, sum)
    }
  }
  const total = reported.size ? [...reported.values()].reduce((sum, day) => sum + day.amount, 0) : null
  if (total !== null && !Number.isFinite(total)) throw incomplete()
  const result: CostVariance = {
    currency, total, reportedDays: reported.size, latest: [...reported.keys()].sort().at(-1),
    reason: mixed ? 'currency' : !reported.size ? 'empty' : partial ? 'partial' :
      spends.some(spend => !spend.resourceGroups.length) ? 'subscription' : !confirmed ? 'unconfirmed' : null,
    matchedDays: 0, actual: null, estimate: null, delta: null, ratio: null,
  }
  if (result.reason) return result
  const window = matchedCosts(spends, snapshots, currency, reported)
  if ('reason' in window) return { ...result, reason: window.reason }
  const { actual, estimate, matchedDays } = window
  const delta = actual - estimate
  if (!Number.isFinite(delta)) return { ...result, reason: 'partial' }
  return { ...result, matchedDays, actual, estimate, delta, ratio: estimate ? delta / estimate : null }
}

// Resource matches can support a side-by-side view, but only a user-confirmed
// scope in comparePortfolio can establish a variance for the entire forecast.
export function matchedCosts(spends: AzureSpend[], snapshots: DailyCostSnapshot[], currency: string,
  reported: Map<string, { amount: number; subscriptions: number }>):
  {reason:'partial'|'no-overlap'|'currency'} | {matchedDays:number; actual:number; estimate:number; start:string; end:string} {
  const first=spends[0]
  if (!first || spends.some(s=>s.from!==first.from || s.to!==first.to)) return { reason:'partial' }
  const daysInMonth = new Date(Date.UTC(Number(first.from.slice(0, 4)), Number(first.from.slice(5, 7)), 0)).getUTCDate()
  const matched = new Set<string>()
  let actual = 0, estimate = 0
  for (const sample of snapshots) {
    if (sample.date < first.from || sample.date >= first.to || !sample.complete || sample.unpricedPolicies ||
      !sample.rows.length || sample.rows.some(row => !Number.isFinite(row.total) || row.total < 0)) continue
    const day = reported.get(sample.date)
    if (day?.subscriptions !== spends.length) continue
    if (sample.rows.some(row => row.currency.toUpperCase() !== currency)) return { reason: 'currency' }
    if (matched.has(sample.date)) return { reason: 'partial' }
    const monthly = sample.rows.reduce((sum, row) => sum + row.total, 0)
    matched.add(sample.date)
    actual += day.amount
    estimate += monthly / daysInMonth
  }
  if (!matched.size) return { reason: 'no-overlap' }
  if (!Number.isFinite(estimate) || !Number.isFinite(actual)) return {reason:'partial'}
  const dates=[...matched].sort()
  return { matchedDays: matched.size, actual, estimate, start:dates[0], end:dates[dates.length-1] }
}

export function compareAzureSpend(spend: AzureSpend, snapshots: DailyCostSnapshot[], currency: string): CostVariance {
  return comparePortfolio([spend], snapshots, currency, true)
}
