'use client'
// Open Backup UI v1.6.0

import { useI18n } from '@/components/providers/i18n-provider'
import { useId } from 'react'
import { Globe2 } from 'lucide-react'
import paths from '@/components/one-alarms/world-paths.json'
import { regionAnchor } from '@/lib/vbazure/cost-regions'
import type { AtlasComparison, CostPair } from '@/lib/vbazure/cost-comparison'
import type { RegionalCost } from '@/lib/vbazure/costs'
import styles from './cost.module.css'

type Point = { x: number; y: number }
type Label = Point & { width: number }

// Place labels in estimated-cost order. Nearby markers keep their true anchor,
// including paired Azure regions that have the same geographic centre.
function placeLabel(point: Point, width: number, height: number, taken: Label[], anchors: Point[]): Label | undefined {
  const step = height + 5
  for (const offset of [0, -step, step, step * 2, -step * 2, step * 3, -step * 3]) {
    for (const direction of [1, -1]) {
      const x = point.x + direction * (width / 2 + 15)
      const y = Math.max(24, Math.min(274, point.y + offset))
      if (x - width / 2 < 5 || x + width / 2 > 715) continue
      if (taken.some(other => Math.abs(other.x - x) < (other.width + width) / 2 + 5 && Math.abs(other.y - y) < step)) continue
      if (anchors.some(anchor => Math.abs(anchor.x - x) < width / 2 + 9 && Math.abs(anchor.y - y) < height / 2 + 8)) continue
      const label = { x, y, width }
      taken.push(label)
      return label
    }
  }
}

export function CostMap({ regions, money, selected, onSelect, annual, currency, comparison }: {
  regions: RegionalCost[]
  money: (value: number) => string
  selected: string[]
  onSelect: (region: string) => void
  annual: boolean
  currency: string
  comparison?: AtlasComparison
}) {
  const { t, formatNumber, formatDate } = useI18n()
  const id = useId()
  const date = (day: string) => formatDate(day, { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const period = comparison && [comparison.start === comparison.end ? date(comparison.start)
    : date(comparison.start) + ' – ' + date(comparison.end), 'UTC',
    formatNumber(comparison.days, { style: 'unit', unit: 'day', unitDisplay: 'long' })].join(' · ')

  // Only live estimates follow the monthly/annual switch. The comparison is
  // already priced for the same set of elapsed days on both sides.
  function amounts(pair?: CostPair) {
    if (!pair) return
    const price = (value: number, signed = false) =>
      formatNumber(value, { style: 'currency', currency, signDisplay: signed ? 'exceptZero' : 'auto' })
    const approximate = comparison?.approximate ? '≈ ' : ''
    const delta = pair.actual - pair.forecast
    return {
      forecast: price(pair.forecast), actual: approximate + price(pair.actual),
      difference: approximate + price(delta, true), over: delta > 0 && price(delta) !== price(0),
    }
  }

  const total = amounts(comparison?.total)
  const estimate = t(annual ? 'Annual estimate' : 'Monthly estimate')
  // A retired policy can have matched charges and no current estimate.
  const prices = new Map(regions.map(region => [region.name, region.total]))
  const rows = Array.from(new Set([...prices.keys(), ...(comparison?.regions.keys() ?? [])]), name => {
    const label = name === 'Unassigned' ? t('Unassigned') : name
    const value = prices.get(name)
    const price = value == null ? '—' : money(value)
    const pair = amounts(comparison?.regions.get(name))
    const description = [label, estimate + ' ' + price]
    if (pair && period) description.push(period, t('Forecast for matched days') + ' ' + pair.forecast,
      t('Actual costs for matched days') + ' ' + pair.actual, t('Cost variance') + ' ' + pair.difference)
    else if (comparison) description.push(t('No matching charges yet.'))
    return { name, label, price, pair, value: value ?? 0, description: description.join(' · ') }
  })
  const mapped = rows.flatMap(region => {
    const anchor = regionAnchor(region.name)
    return anchor ? [{ ...region, ...anchor }] : []
  })
  const peak = mapped[0]?.value || 1
  const placed: Label[] = []
  const unlocated = rows.length - mapped.length
  return <div className={styles.world}>
    <div className={styles.mapTitle}>
      <Globe2 size={15} /> {t('Workload regions')}
      {unlocated > 0 && <span>{t('Unmapped regions')} · {formatNumber(unlocated)}</span>}
      {period && <span>{period}</span>}
    </div>
    {total && <div className={styles.comparison}>
      <span className={styles.predicted}>{t('Forecast')} <strong>{total.forecast}</strong></span>
      <span className={styles.actual}>{t('Actual costs')} <strong>{total.actual}</strong></span>
      <span>{t('Cost variance')} <strong className={styles.delta} data-over={total.over}>{total.difference}</strong></span>
      {!!comparison?.excluded && <span title={t('Charges from shared resources are excluded.')}>
        {t('Shared or unassigned')} <strong>{formatNumber(comparison.excluded, { style:'currency',currency })}</strong>
      </span>}
    </div>}
    {comparison && <div className={styles.coverage}>
      {t('Matched charges')} · {t('Matched days only')}
      {!!comparison.excluded && <> · {t('Charges from shared resources are excluded.')}</>}
      {comparison.approximate && <> · {t('Policy attribution is approximate.')}</>}
    </div>}
    <svg className={styles.map} viewBox="0 0 720 298" aria-label={t('Workload regions')}>
      <defs>
        <linearGradient id={id + '-land'} x1="0%" y1="0%" x2="100%" y2="85%">
          <stop stopColor="var(--map-relief)" /><stop offset=".7" stopColor="var(--map-land)" /><stop offset="1" stopColor="var(--map-coast)" />
        </linearGradient>
        <pattern id={id + '-grid'} width="60" height="60" patternUnits="userSpaceOnUse">
          <path d="M0 60 V0 H60" fill="none" stroke="var(--map-accent)" opacity=".17" strokeWidth=".7" />
        </pattern>
      </defs>
      <rect width="720" height="298" fill={`url(#${id}-grid)`} />
      <g fill={`url(#${id}-land)`} stroke="var(--map-ink)" strokeOpacity=".35" strokeWidth=".52">
        {paths.map((path, i) => <path key={i} d={path} />)}
      </g>
      {mapped.map(region => {
        const { pair, description } = region
        const title = region.label + (pair ? '  ' + pair.difference : '')
        const price = comparison ? '—' : region.price
        const width = pair ? (pair.forecast.length + pair.actual.length) * 6.8 + 47 : price.length * 6.5 + 16
        const height = comparison ? 38 : 30
        const label = placeLabel(region, Math.max(76, title.length * 5.8 + 16, width), height, placed, mapped)
        const radius = 3 + 3.5 * Math.sqrt(region.value / peak)
        const accent = !comparison ? 'var(--map-forecast)' : !pair ? 'var(--map-muted)'
          : pair.over ? 'var(--map-over)' : 'var(--map-actual)'
        return <g key={region.name} className={styles.pin} tabIndex={0} role="button"
          aria-label={description} aria-pressed={selected.includes(region.name)}
          onClick={() => onSelect(region.name)}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onSelect(region.name)
            }
          }}>
          <title>{description}</title>
          {label && <line x1={region.x} y1={region.y} x2={label.x + Math.sign(region.x - label.x) * label.width / 2} y2={label.y} stroke="var(--map-accent)" opacity=".8" />}
          <circle cx={region.x} cy={region.y} r={radius * 2.5} fill={accent} opacity=".14" />
          <circle cx={region.x} cy={region.y} r={radius + 3} fill={accent} fillOpacity=".22" stroke={accent} strokeWidth=".6" />
          <circle cx={region.x} cy={region.y} r={radius} fill={accent} stroke="var(--map-surface)" strokeWidth="1.35" />
          {label && <g transform={`translate(${label.x} ${label.y})`}>
            <rect className={styles.callout} x={-label.width / 2} y={-height / 2} rx="5" width={label.width} height={height} />
            <text y={comparison ? -5 : -3} fill="var(--map-ink)" textAnchor="middle" fontSize={comparison ? 10 : 8.7}>
              {region.label}{pair && <tspan dx="7" fill={accent}>{pair.difference}</tspan>}
            </text>
            <text y={comparison ? 10 : 9} fill={accent} textAnchor="middle" fontWeight="650" fontSize="11.4">
              {pair ? <><tspan fill="var(--map-forecast)">▪ {pair.forecast}</tspan><tspan dx="9" fill="var(--map-actual)">● {pair.actual}</tspan></> : price}
            </text>
          </g>}
        </g>
      })}
    </svg>
    <div className={styles.regions} aria-label={t('Workload regions')}>
      {rows.map(({ name, label, price, pair, description }) => <button key={name} type="button" aria-pressed={selected.includes(name)}
        aria-label={description} title={description} onClick={() => onSelect(name)}>
        <span>{label}<strong>{comparison && (t(annual ? 'Annual' : 'Monthly') + ' · ')}{price}</strong></span>
        {comparison && (pair ? <span>
          <span className={styles.predicted}>{pair.forecast}</span>
          <span className={styles.actual}>{pair.actual}</span>
          <strong className={styles.delta} data-over={pair.over}>{pair.difference}</strong>
        </span> : <span>{t('No matching charges yet.')}</span>)}
      </button>)}
    </div>
  </div>
}
