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
import { hrefFor } from './presentation'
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
  const {t} = useI18n()
  const costs = costMix(day)
  const keys = costKeys.filter(key => costs[key] !== undefined)
  return <div className={styles.mix}>
    <h2>{t('Monthly estimate')}</h2>
    {keys.length ? keys.map(key => <div key={key}>
      <span>{t(costCategories[key])}</span>
      <div><i style={{ width: (day.total ? Math.min(100, 100 * (costs[key] ?? 0) / day.total) : 0) + '%',
        background: palette[costKeys.indexOf(key)] }} /></div>
      <strong>{money(costs[key])}</strong>
    </div>) : <p>{t('No data')}</p>}
  </div>
}

function Timeline({ series, day, money, select }: {
  series: HistorySeries; day: CostDay; money: Money; select: (date: string) => void
}) {
  const { t, formatDate, formatNumber } = useI18n()
  const [hover, setHover] = useState<number>()
  const { days, peak, values } = series
  const index = hover ?? days.indexOf(day)
  const active = days[index] ?? day
  const max = peak || 1
  const ticks = Array.from(new Set(Array.from({ length: 5 }, (_, tick) => Math.round((days.length - 1) * tick / 4))))
  return <div className={styles.timeline}>
    <div className={styles.hoverLabel}>
      <h2>{t('Monthly estimate over time')}</h2>
      <span>{formatDate(active.date, { dateStyle: 'medium', timeZone: 'UTC' })} · {active.total == null
        ? t(states[active.state]) : money(active.total) + (active.state === 'partial' ? ' · ' + t('Partial') : '')}</span>
    </div>
    <div className={styles.plot} onPointerLeave={() => setHover(undefined)}>
      {[0, .25, .5, .75, 1].map(frac => <div key={frac} className={styles.line} style={{ bottom: frac * 100 + '%' }}>
        <span>{formatNumber(frac * max, { notation: 'compact', maximumFractionDigits: 2 })}</span></div>)}
      {days.map((row, i) => <button key={row.date} className={styles.column} type="button" data-state={row.state}
        aria-pressed={row === day} aria-label={row.date + ' · ' + t(states[row.state]) + ' · ' + money(row.total)}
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
      {!!series.missing && <span><i data-state="missing" />{t('No snapshot')}</span>}
      {!!series.partial && <span><i data-state="partial" />{t('Partial estimate')}</span>}
      {days.some(row => row.state === 'unmatched') && <span><i data-state="unmatched" />{t('No matching prices')}</span>}
    </div>
  </div>
}

function Distribution({ day, series, group, setGroup, money }: {
  day: CostDay; series: HistorySeries; group: CostGroup; setGroup: (value: CostGroup) => void; money: Money
}) {
  const { t, formatNumber } = useI18n()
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
    <div className={styles.switch} role="group" aria-label={t('Group by')}>
      <button aria-pressed={group === 'region'} type="button" onClick={() => setGroup('region')}>{t('By region')}</button>
      <button aria-pressed={group === 'policy'} type="button" onClick={() => setGroup('policy')}>{t('By policy')}</button>
    </div>
    <div className={styles.shares}>
      <div className={ui.ring} style={{ background: day.total ? 'conic-gradient(' + pieces.map(piece => piece.arc).join(',') + ')' : 'var(--border)' }}>
        <div><strong>{formatNumber(count)}</strong>{t(group === 'region' ? 'Regions' : 'Policies')}</div>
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
  const {t, formatDate,formatNumber} = useI18n()
  const [page, setPage] = useState(0)
  const sorted = [...day.rows].sort((a, b) => b.total - a.total)
  const size = 25
  const current = Math.min(page, Math.max(0, Math.ceil(sorted.length / size) - 1))
  const prior = new Map(baseline?.rows.map(row => [JSON.stringify([row.policyId, row.region]), row.total]))
  const changes = !!costChange(day, baseline)
  const categories = costKeys.filter(key => day.rows.some(row => row.costs[key] !== undefined))
  return <>
    <div className={styles.tableTitle}>
      <h2>{t('Policies and regions')}</h2><span>{day.capturedAt && formatDate(day.capturedAt,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'})} UTC</span>
    </div>
    <div className={ops.tableScroll}>
      <table className={cn(ops.table, ui.grid, styles.table)}>
        <thead><tr><th>{t('Job or policy')}</th><th>{t('Region')}</th><th>{t('Objects')}</th>
          {categories.map(key => <th key={key}>{t(costCategories[key])}</th>)}
          <th>{t('Monthly estimate')}</th>{changes && baseline && <th>{t('Change since {date}',{date:formatDate(baseline.date,{dateStyle:'medium',timeZone:'UTC'})})}</th>}
        </tr></thead>
        <tbody>{sorted.slice(current * size, (current + 1) * size).map(row => {
          const key = JSON.stringify([row.policyId, row.region])
          const previous = prior.get(key)
          const difference = previous == null ? null : row.total - previous
          return <tr key={key}>
            <td><Link className={ui.titleLink} href={hrefFor('jobs', { policy: row.policyId })}>{row.policyName}</Link></td>
            <td><Link className={ui.headerLink} href={costAtlasHref({ region: row.region, currency, days: String(days) })} title={t('Show on map')}>
              {row.region} <ArrowUpRight size={12} /></Link></td>
            <td>{formatNumber(row.objectCount)}</td>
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
  const { t, formatDate, formatNumber, locale } = useI18n()
  const [selected, select] = useState('')
  const day = series.available.find(row => row.date === selected) ?? series.latest
  const { currency, policies, regions, search } = filters
  const currencyFormat = useMemo(() => currency ? new Intl.NumberFormat(locale, { style: 'currency', currency }) : undefined, [locale, currency])
  const money = (value: number | undefined | null) => value == null || !currencyFormat ? '—' : currencyFormat.format(value)
  const date = (value: string) => formatDate(value, { dateStyle: 'medium', timeZone: 'UTC' })
  if (!day) return <div className={ops.empty}>
    <ChartNoAxesCombined size={24} />
    {regions.length || policies.length || search ? <>
      {t('No matching prices')}
      <Button size="sm" variant="outline" onClick={clear}>{t('Clear filters')}</Button>
    </> : data.snapshots.length
      ? t('No priced objects.')
      : t('Waiting for the first estimate.')}
  </div>
  const baseline = series.baseline
  const change = costChange(day, baseline)
  const isPartial = day.state === 'partial'
  return <div className={styles.content}>
    <div className={styles.metrics}>
      <div><span>{t(isPartial ? 'Partial estimate' : 'Monthly estimate')} · {currency}</span>
        <strong>{money(day.total)}</strong><small>{date(day.date)}</small></div>
      <div><span>{t('Change from baseline')}</span><strong>{change && change.delta > 0 && '+'}{money(change?.delta)}</strong>
        <small>{change && baseline ? <>
          {change.ratio !== null && formatNumber(change.ratio, { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 1 }) + ' · '}
          {t('Since {date}',{date:date(baseline.date)})}</> : t(isPartial ? 'Partial' : 'Baseline')}</small></div>
      <div><span>{t('Matching policies')}</span><strong>{formatNumber(new Set(day.rows.map(row => row.policyId)).size)}</strong>
        <small>{t('Regions')} · {formatNumber(new Set(day.rows.map(row => row.region)).size)}</small></div>
      <div><span>{t('Days with estimates')}</span><strong>{formatNumber(series.available.length)} <em>/ {formatNumber(series.days.length)}</em></strong>
        <small>{t('Missing')} · {formatNumber(series.missing)} · {t('Partial')} · {formatNumber(series.partial)}</small></div>
    </div>
    {series.available.length > 1 && <div className={styles.context}>
      <label className={ui.selector}>{t('Snapshot')}<select value={day.date} onChange={event => select(event.target.value)}>
        {series.available.slice().reverse().map(row => <option key={row.date} value={row.date}>{date(row.date)}{row.state === 'partial' ? ' · ' + t('Partial') : ''}</option>)}
      </select></label>
    </div>}
    {isPartial && <div className={styles.issue}><TriangleAlert size={15}/>{t('Pricing unavailable or incomplete')}</div>}
    <div className={styles.visuals}>
      {series.available.length < 2 ? <Mix day={day} money={money} /> : <Timeline series={series} day={day} money={money} select={select} />}
      <Distribution day={day} series={series} group={group} setGroup={setGroup} money={money} />
    </div>
    <Breakdown key={day.date} day={day} baseline={baseline} currency={currency} money={money} days={data.days} />
  </div>
}

export function PredictionHistory({ data, filters, clear, changeDays }: {
  data: AzureCostHistory; filters: ExplorerFilters; clear: () => void; changeDays: (days: number) => void
}) {
  const [group, setGroup] = useState<CostGroup>('region')
  const { t, formatDate, formatNumber } = useI18n()
  const series = useMemo(() => historySeries(data, filters, group), [data, filters, group])
  const chart = useMemo(() => chartWindow(series), [series])
  const first = chart.days[0]?.date
  return <section aria-label={t('Prediction history')}>
    <div className={styles.historyTitle}>
      <div>
        <h2><CalendarClock size={17} />{t('Prediction history')}</h2>
        {first && <p>{t('Since {date}',{date:formatDate(first, {dateStyle:'medium',timeZone:'UTC'})})}</p>}
      </div>
      <div className={styles.historyActions}>
        <label className={ui.selector}>{t('History period')}<select value={data.days} onChange={event => changeDays(Number(event.target.value))}>
          {historyRanges.map(value => <option key={value} value={value}>{formatNumber(value,{style:'unit',unit:'day',unitDisplay:'long'})}</option>)}
        </select></label>
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button variant="outline" size="sm" disabled={!series.available.length}>
            <Download size={15} />{t('Export')}<ChevronDown size={14} /></Button></DropdownMenuTrigger>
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
