'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useMemo, useState } from 'react'
import { ArrowUpRight, CalendarClock, ChevronDown, ChartNoAxesCombined, Download, TriangleAlert } from 'lucide-react'
import { Pager } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { chartWindow, costAtlasHref } from '@/lib/vbazure/cost-atlas'
import { cn } from '@/lib/utils'
import { costChange, costMix, historyCsv, historySeries, type CostDay,
  type CostGroup, type ExplorerFilters, type HistorySeries } from '@/lib/vbazure/cost-explorer'
import type { AzureCostHistory } from '@/lib/vbazure/cost-history'
import { costCategories, costKeys } from '@/lib/vbazure/costs'
import { hrefFor, number, stamp } from './presentation'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './cost-explorer.module.css'

const palette = ['#327edb', '#22b19a', '#9a80de', '#e3a441', '#c96c91', '#8391a8']
const states = { complete: 'Complete', missing: 'No snapshot', partial: 'Partial estimate', unmatched: 'No matching prices' }
type Money = (value: number | null | undefined) => string
export const historyRanges = [7, 30, 90, 365]

function exportHistory(data: AzureCostHistory, days: CostDay[], filters: ExplorerFilters, format: 'csv' | 'json') {
  const csv = format === 'csv'
  const content = csv ? historyCsv(days, filters.currency) : JSON.stringify({
    source: data.source.name, asOf: data.asOf, timeZone: 'UTC', filters, unit: 'Estimated monthly cost', days,
  }, null, 2)
  const url = URL.createObjectURL(new Blob([content], { type: csv ? 'text/csv;charset=utf-8' : 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'azure-cost-predictions-' + filters.currency + '-' + days[0].date + '-' + days.at(-1)!.date + '.' + format
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Mix({ day, money }: { day: CostDay; money: Money }) {
  const costs = costMix(day)
  const keys = costKeys.filter(key => costs[key] !== undefined)
  return <div className={styles.mix}>
    <h2>Estimated monthly charges</h2>
    {keys.length ? keys.map(key => <div key={key}>
      <span>{costCategories[key]}</span>
      <div><i style={{ width: (day.total ? Math.min(100, 100 * (costs[key] ?? 0) / day.total) : 0) + '%',
        background: palette[costKeys.indexOf(key)] }} /></div>
      <strong>{money(costs[key])}</strong>
    </div>) : <p>No category breakdown for this estimate.</p>}
    <p><CalendarClock size={16} />{day.state === 'partial' ? 'The first complete estimate will set the baseline.'
      : 'Baseline recorded. A second complete day will show how your estimate changed.'}</p>
  </div>
}

function Timeline({ series, day, money, select }: {
  series: HistorySeries; day: CostDay; money: Money; select: (date: string) => void
}) {
  const { formatDate, formatNumber } = useI18n()
  const [hover, setHover] = useState<number>()
  const { days, peak, values } = series
  const index = hover ?? days.indexOf(day)
  const active = days[index] ?? day
  const max = peak || 1
  const ticks = Array.from(new Set(Array.from({ length: 5 }, (_, tick) => Math.round((days.length - 1) * tick / 4))))
  return <div className={styles.timeline}>
    <div className={styles.hoverLabel}>
      <h2>Monthly estimate over time</h2>
      <span>{formatDate(active.date, { dateStyle: 'medium', timeZone: 'UTC' })} · {active.total == null
        ? states[active.state] : money(active.total) + (active.state === 'partial' ? ' · Partial' : '')}</span>
    </div>
    <div className={styles.plot} onPointerLeave={() => setHover(undefined)}>
      {[0, .25, .5, .75, 1].map(frac => <div key={frac} className={styles.line} style={{ bottom: frac * 100 + '%' }}>
        <span>{formatNumber(frac * max, { notation: 'compact', maximumFractionDigits: 2 })}</span></div>)}
      {days.map((row, i) => <button key={row.date} className={styles.column} type="button" data-state={row.state}
        aria-pressed={row === day} aria-label={row.date + ' · ' + states[row.state] + ' · ' + money(row.total)}
        aria-disabled={row.total === null} tabIndex={row === day ? 0 : -1}
        onPointerEnter={() => setHover(i)} onClick={() => row.total !== null && select(row.date)}
        onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          const next = series.available[series.available.indexOf(day) + (event.key === 'ArrowLeft' ? -1 : 1)]
          if (next) {
            select(next.date)
            setHover(undefined)
            event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('button[aria-label^="' + next.date + '"]')?.focus()
          }
        }}>
        {row.total !== null && <span className={styles.stack} style={{ height: row.total / max * 100 + '%' }}>
          {values[i].map((amount, position) => amount !== null && amount > 0 && <i key={position}
            style={{ background: palette[position], flex: amount }} />)}
        </span>}
      </button>)}
      {ticks.map(i => <span key={i} className={styles.tick} style={{ left: (i + .5) / days.length * 100 + '%' }}>
        {formatDate(days[i].date, { month: 'short', day: 'numeric', timeZone: 'UTC' })}</span>)}
    </div>
    <div className={styles.key}>
      {!!series.missing && <span><i data-state="missing" />No snapshot</span>}
      {!!series.partial && <span><i data-state="partial" />Partial estimate</span>}
      {days.some(row => row.state === 'unmatched') && <span><i data-state="unmatched" />No matching prices</span>}
      <span>Select a bar to inspect a date.</span>
    </div>
  </div>
}

function Distribution({ day, series, group, setGroup, money }: {
  day: CostDay; series: HistorySeries; group: CostGroup; setGroup: (value: CostGroup) => void; money: Money
}) {
  const { formatNumber } = useI18n()
  const split = series.values[series.days.indexOf(day)]
  let cursor = 0
  const pieces = split.map((amount, index) => {
    const start = cursor
    const share = day.total && amount != null ? amount / day.total : 0
    cursor += share * 100
    return { amount, share, label: series.labels[index], color: palette[index], arc: palette[index] + ' ' + start + '% ' + cursor + '%' }
  })
  const count = new Set(day.rows.map(row => group === 'region' ? row.region : row.policyId)).size
  return <div className={styles.distribution}>
    <div className={styles.switch} role="group" aria-label="Group costs by">
      <button aria-pressed={group === 'region'} type="button" onClick={() => setGroup('region')}>By region</button>
      <button aria-pressed={group === 'policy'} type="button" onClick={() => setGroup('policy')}>By policy</button>
    </div>
    <div className={styles.shares}>
      <div className={ui.ring} style={{ background: day.total ? 'conic-gradient(' + pieces.map(piece => piece.arc).join(',') + ')' : 'var(--border)' }}>
        <div><strong>{number(count)}</strong>{group === 'region' ? (count === 1 ? 'region' : 'regions') : (count === 1 ? 'policy' : 'policies')}</div>
      </div>
      <div className={styles.legend}>
        {pieces.map(piece => <div key={piece.color}>
          <i style={{ background: piece.color }} />
          <span title={piece.label}>{piece.label}</span>
          <small>{piece.amount !== null && !!day.total && formatNumber(piece.share, { style: 'percent', maximumFractionDigits: 1 })}</small>
          <strong>{money(piece.amount)}</strong>
        </div>)}
      </div>
    </div>
  </div>
}

function Breakdown({ day, baseline, currency, money, days }: { day: CostDay; baseline?: CostDay; currency: string; money: Money; days: number }) {
  const [page, setPage] = useState(0)
  const sorted = [...day.rows].sort((a, b) => b.total - a.total)
  const size = 25
  const current = Math.min(page, Math.max(0, Math.ceil(sorted.length / size) - 1))
  const prior = new Map(baseline?.rows.map(row => [JSON.stringify([row.policyId, row.region]), row.total]))
  const changes = !!costChange(day, baseline)
  const categories = costKeys.filter(key => day.rows.some(row => row.costs[key] !== undefined))
  return <>
    <div className={styles.tableTitle}>
      <h2>Policy and region breakdown</h2><span>Captured {stamp(day.capturedAt)} UTC</span>
    </div>
    <div className={ops.tableScroll}>
      <table className={cn(ops.table, ui.grid, styles.table)}>
        <thead><tr><th>Job or policy</th><th>Region</th><th>Objects</th>
          {categories.map(key => <th key={key}>{costCategories[key]}</th>)}
          <th>Monthly estimate</th>{changes && <th>Change since {baseline?.date}</th>}
        </tr></thead>
        <tbody>{sorted.slice(current * size, (current + 1) * size).map(row => {
          const key = JSON.stringify([row.policyId, row.region])
          const previous = prior.get(key)
          const difference = previous == null ? null : row.total - previous
          return <tr key={key}>
            <td><Link className={ui.titleLink} href={hrefFor('jobs', { policy: row.policyId })}>{row.policyName}</Link></td>
            <td><Link className={ui.headerLink} href={costAtlasHref({ region: row.region, currency, days: String(days) })} title="View this region on the map">
              {row.region} <ArrowUpRight size={12} /></Link></td>
            <td>{number(row.objectCount)}</td>
            {categories.map(category => <td key={category}>{money(row.costs[category])}</td>)}
            <td><strong>{money(row.total)}</strong></td>
            {changes && <td>{difference != null && difference > 0 && '+'}{money(difference)}</td>}
          </tr>
        })}</tbody>
      </table>
    </div>
    <Pager page={current} count={sorted.length} size={size} onChange={setPage} label="cost estimates" />
  </>
}

function Results({ data, series, filters, group, setGroup, clear }: {
  data: AzureCostHistory; series: HistorySeries; filters: ExplorerFilters; group: CostGroup; setGroup: (group: CostGroup) => void; clear: () => void
}) {
  const { formatDate, formatNumber, locale } = useI18n()
  const [selected, select] = useState('')
  const day = series.available.find(row => row.date === selected) ?? series.latest
  const { currency, policies, regions, search } = filters
  const currencyFormat = useMemo(() => currency ? new Intl.NumberFormat(locale, { style: 'currency', currency }) : undefined, [locale, currency])
  const money = (value: number | undefined | null) => value == null || !currencyFormat ? '—' : currencyFormat.format(value)
  const date = (value: string) => formatDate(value, { dateStyle: 'medium', timeZone: 'UTC' })
  if (!day) return <div className={ops.empty}>
    <ChartNoAxesCombined size={24} />
    {regions.length || policies.length || search ? <>
      No monthly estimates match these filters.
      <Button size="sm" variant="outline" onClick={clear}>Reset filters</Button>
    </> : data.snapshots.length
      ? 'No priced objects in these snapshots. Check policy coverage in the map above.'
      : 'Waiting for the first monthly estimate. History starts with the first UTC capture.'}
  </div>
  const baseline = series.baseline
  const change = costChange(day, baseline)
  const isPartial = day.state === 'partial'
  return <div className={styles.content}>
    <div className={styles.metrics}>
      <div><span>{isPartial ? 'Partial monthly estimate' : 'Monthly estimate'} · {currency}</span>
        <strong>{money(day.total)}</strong><small>{date(day.date)}</small></div>
      <div><span>Change from baseline</span><strong>{change && change.delta > 0 && '+'}{money(change?.delta)}</strong>
        <small>{change && baseline ? <>
          {change.ratio !== null && formatNumber(change.ratio, { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 1 }) + ' · '}
          Since {date(baseline.date)}</> : isPartial ? 'Partial day excluded' : 'First complete day'}</small></div>
      <div><span>Matching policies</span><strong>{number(new Set(day.rows.map(row => row.policyId)).size)}</strong>
        <small>Regions · {number(new Set(day.rows.map(row => row.region)).size)}</small></div>
      <div><span>Days with estimates</span><strong>{number(series.available.length)} <em>/ {series.days.length}</em></strong>
        <small>{number(series.missing)} missing · {number(series.partial)} partial</small></div>
    </div>
    <div className={styles.context}>
      <span>Each day shows the monthly estimate at capture time. Actual Azure charges may differ.</span>
      {series.available.length > 1 && <label className={ui.selector}>Snapshot<select value={day.date} onChange={event => select(event.target.value)}>
        {series.available.slice().reverse().map(row => <option key={row.date} value={row.date}>{date(row.date)}{row.state === 'partial' ? ' · Partial' : ''}</option>)}
      </select></label>}
    </div>
    {isPartial && <div className={styles.issue}><TriangleAlert size={15} />
      This snapshot has incomplete pricing. {day.unpricedPolicies ? number(day.unpricedPolicies) + ' policies have pricing gaps.' : ''} Changes require two complete dates.</div>}
    <div className={styles.visuals}>
      {series.available.length < 2 ? <Mix day={day} money={money} /> : <Timeline series={series} day={day} money={money} select={select} />}
      <Distribution day={day} series={series} group={group} setGroup={setGroup} money={money} />
    </div>
    <Breakdown key={day.date} day={day} baseline={baseline} currency={currency} money={money} days={data.days} />
    <p className={ops.panelFoot}>The chart starts at the first saved prediction in this window. Export includes the full window, with blank prices for missing dates.</p>
  </div>
}

export function PredictionHistory({ data, filters, clear, changeDays }: {
  data: AzureCostHistory; filters: ExplorerFilters; clear: () => void; changeDays: (days: number) => void
}) {
  const [group, setGroup] = useState<CostGroup>('region')
  const { formatDate } = useI18n()
  const series = useMemo(() => historySeries(data, filters, group), [data, filters, group])
  const chart = useMemo(() => chartWindow(series), [series])
  const first = chart.days[0]?.date
  return <section aria-label="Azure monthly estimate history">
    <div className={styles.historyTitle}>
      <div>
        <h2><CalendarClock size={17} />Prediction history</h2>
        <p>{first && <>First capture in this window · {formatDate(first, { dateStyle: 'medium', timeZone: 'UTC' })}. </>}
          Open Backup UI saves one estimate per UTC day. Veeam provides current predictions only.</p>
      </div>
      <div className={styles.historyActions}>
        <label className={ui.selector}>History<select value={data.days} onChange={event => changeDays(Number(event.target.value))}>
          {historyRanges.map(value => <option key={value} value={value}>{value} days</option>)}
        </select></label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline" size="sm" disabled={!series.available.length}>
            <Download size={15} />Export<ChevronDown size={14} /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(['csv', 'json'] as const).map(format => <DropdownMenuItem key={format}
              onSelect={() => exportHistory(data, series.days, filters, format)}>{format.toUpperCase()}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
    <Results data={data} series={chart} filters={filters} group={group} setGroup={setGroup} clear={clear} />
  </section>
}
