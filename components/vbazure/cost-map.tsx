'use client'
// Open Backup UI v1.6.0

import { useI18n } from '@/components/providers/i18n-provider'
import { useId } from 'react'
import { Globe2 } from 'lucide-react'
import paths from '@/components/one-alarms/world-paths.json'
import { regionAnchor } from '@/lib/vbazure/cost-regions'
import type { RegionalCost } from '@/lib/vbazure/costs'
import styles from './cost.module.css'

type Point = { x: number; y: number }
type Label = Point & { width: number }

// Place labels in estimated-cost order. Nearby markers keep their true anchor,
// including paired Azure regions that have the same geographic centre.
function placeLabel(point: Point, width: number, taken: Label[], anchors: Point[]): Label | undefined {
  for (const offset of [0, -34, 34, 68, -68, 102, -102]) {
    for (const direction of [1, -1]) {
      const x = point.x + direction * (width / 2 + 15)
      const y = Math.max(24, Math.min(274, point.y + offset))
      if (x - width / 2 < 5 || x + width / 2 > 715) continue
      if (taken.some(other => Math.abs(other.x - x) < (other.width + width) / 2 + 5 && Math.abs(other.y - y) < 34)) continue
      if (anchors.some(anchor => Math.abs(anchor.x - x) < width / 2 + 9 && Math.abs(anchor.y - y) < 23)) continue
      const label = { x, y, width }
      taken.push(label)
      return label
    }
  }
}

export function CostMap({ regions, money, selected, onSelect }: {
  regions: RegionalCost[]
  money: (value: number) => string
  selected: string[]
  onSelect: (region: string) => void
}) {
  const {t,formatNumber}=useI18n()
  const id = useId()
  const mapped = regions.flatMap(region => {
    const anchor = regionAnchor(region.name)
    return anchor ? [{ ...region, ...anchor }] : []
  })
  const peak = mapped[0]?.total || 1
  const placed: Label[] = []
  const unlocated = regions.length - mapped.length
  return <div className={styles.world}>
    <div className={styles.mapTitle}>
      <Globe2 size={15} /> {t('Workload regions')}
      {unlocated > 0 && <span>{t('Unmapped regions')} · {formatNumber(unlocated)}</span>}
    </div>
    <svg className={styles.map} viewBox="0 0 720 298" aria-label={t('Workload regions')}>
      <defs>
        <linearGradient id={id + '-land'} x1="0%" y1="0%" x2="100%" y2="85%">
          <stop stopColor="#326a9b" /><stop offset=".7" stopColor="#26557e" /><stop offset="1" stopColor="#1d6580" />
        </linearGradient>
        <pattern id={id + '-grid'} width="60" height="60" patternUnits="userSpaceOnUse">
          <path d="M0 60 V0 H60" fill="none" stroke="#7bb6e3" opacity=".17" strokeWidth=".7" />
        </pattern>
      </defs>
      <rect width="720" height="298" fill={`url(#${id}-grid)`} />
      <g fill={`url(#${id}-land)`} stroke="#8ac6f1" strokeOpacity=".35" strokeWidth=".52">
        {paths.map((path, i) => <path key={i} d={path} />)}
      </g>
      {mapped.map(region => {
        const price = money(region.total)
        const label = placeLabel(region, Math.max(76, region.name.length * 5.6 + 16, price.length * 6.4 + 16), placed, mapped)
        const radius = 3 + 3.5 * Math.sqrt(region.total / peak)
        return <g key={region.name} className={styles.pin} tabIndex={0} role="button"
          aria-label={region.name + ', ' + price} aria-pressed={selected.includes(region.name)}
          onClick={() => onSelect(region.name)}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onSelect(region.name)
            }
          }}>
          <title>{region.name + ' · ' + price}</title>
          {label && <line x1={region.x} y1={region.y} x2={label.x + Math.sign(region.x - label.x) * label.width / 2} y2={label.y} stroke="#67e8f9" opacity=".8" />}
          <circle cx={region.x} cy={region.y} r={radius * 2.5} fill="#38f9d4" opacity=".14" />
          <circle cx={region.x} cy={region.y} r={radius + 3} fill="#08d9cd" fillOpacity=".22" stroke="#2dd4bf" strokeWidth=".6" />
          <circle cx={region.x} cy={region.y} r={radius} fill="#5ce9d2" stroke="#d9fffa" strokeWidth="1.1" />
          {label && <g transform={`translate(${label.x} ${label.y})`}>
            <rect className={styles.callout} x={-label.width / 2} y="-15" rx="4" width={label.width} height="30" />
            <text y="-3" fill="#d1eaff" textAnchor="middle" fontSize="8.7">{region.name}</text>
            <text y="9" fill="#7bffdf" textAnchor="middle" fontWeight="650" fontSize="11.4">{price}</text>
          </g>}
        </g>
      })}
    </svg>
    <div className={styles.regions} aria-label={t('Workload regions')}>
      {regions.map(region => <button key={region.name} type="button" aria-pressed={selected.includes(region.name)} onClick={() => onSelect(region.name)}>
        {region.name}<strong>{money(region.total)}</strong>
      </button>)}
    </div>
  </div>
}
