'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useEffect, useRef, type ReactNode } from 'react'
import { AppWindow, ArrowLeft, ArrowRight, ChevronRight, Cloud, Database, Files, Fingerprint, Globe2, Info, Layers3, Laptop, Monitor, Network, Server, UserRound, Users, UsersRound } from 'lucide-react'
import type { OverviewInventorySource, OverviewWorkloadGroup } from '@/lib/overview/inventory'
import { pulseHref, pulseSectionForCategory, type PulseFilters, type PulseSection } from '@/lib/overview/pulse-filters'
import type { HistoryDays, HistoryMode } from '@/lib/overview/history'
import { sourceLabel } from '@/lib/overview/directory'
import { DataLoading } from '@/components/ui/data-loading'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useI18n } from '@/components/providers/i18n-provider'
import styles from './overview.module.css'

// Secondary slices blend chart tokens to keep categories stable when a
// group is filtered or the branding palette changes.
function shade(base: number, tint: number) {
  return 'color-mix(in srgb, var(--chart-' + base + ') 66%, var(--chart-' + tint + '))'
}

const categoryStyles = {
  datacenter: { color: 'var(--chart-2)', Icon: Server },
  vbm: { color: 'var(--chart-1)', Icon: Users },
  iaas: { color: 'var(--chart-4)', Icon: Cloud },
  'vbr-vms': { color: 'var(--chart-2)', Icon: Monitor },
  'vbr-aws-ec2': { color: 'var(--chart-3)', Icon: Monitor },
  'vbr-aws-vpc': { color: 'var(--chart-1)', Icon: Network },
  'vbr-aws-efs': { color: shade(1, 2), Icon: Files },
  'vbr-aws-rds': { color: 'var(--chart-4)', Icon: Database },
  'vbr-aws-dynamodb': { color: 'var(--chart-5)', Icon: Database },
  'vbr-aws-fsx': { color: shade(1, 3), Icon: Files },
  'vbr-aws-redshift': { color: shade(5, 1), Icon: Database },
  'vbr-aws-redshiftserverless': { color: shade(3, 5), Icon: Database },
  'vbr-azure-vm': { color: shade(2, 4), Icon: Monitor },
  'vbr-azure-sql': { color: shade(4, 2), Icon: Database },
  'vbr-azure-fileshare': { color: shade(1, 4), Icon: Files },
  'vbr-azure-vnet': { color: shade(2, 1), Icon: Network },
  'vbr-azure-cosmosdb': { color: shade(4, 5), Icon: Database },
  'vbr-azure-postgresflexibleserver': { color: shade(4, 1), Icon: Database },
  'vbr-google-instance': { color: shade(2, 3), Icon: Monitor },
  'vbr-google-mysql': { color: shade(3, 4), Icon: Database },
  'vbr-google-postgresql': { color: shade(1, 5), Icon: Database },
  'vbr-google-spanner': { color: shade(4, 3), Icon: Database },
  'vbr-computers': { color: shade(2, 5), Icon: Laptop },
  'vbr-unstructured': { color: shade(5, 3), Icon: Files },
  'vbr-applications': { color: shade(5, 4), Icon: AppWindow },
  'vbr-entra': { color: shade(3, 1), Icon: Fingerprint },
  'vbr-other': { color: 'var(--muted-foreground)', Icon: Database },
  'vbm-User': { color: 'var(--chart-1)', Icon: UserRound },
  'vbm-Site': { color: 'var(--chart-4)', Icon: Globe2 },
  'vbm-Team': { color: 'var(--chart-5)', Icon: UsersRound },
  'vbm-Group': { color: 'var(--chart-3)', Icon: Users },
}
function styleFor(id: string) {
  return Object.hasOwn(categoryStyles, id) ? categoryStyles[id as keyof typeof categoryStyles] : { color: 'var(--muted-foreground)', Icon: Network }
}

const sections = [
  {id:'datacenter', platform:'vbr', label:'Datacenter'},
  {id:'vbm', platform:'vbm', label:'Microsoft 365'},
  {id:'iaas', platform:'vbr', label:'IaaS'},
] as const
type ChartItem = { id:string; label:string; count:number|null } & ({href:string} | {section:PulseSection})

function ChartControl({item, onSelect, className, children}: {
  item:ChartItem; onSelect:(section:PulseSection)=>void; className?:string; children:ReactNode
}) {
  return 'href' in item
    ? <Link href={item.href} prefetch={false} className={className}>{children}</Link>
    : <button type="button" data-section={item.section} className={className} onClick={()=>onSelect(item.section)}>{children}</button>
}

function ringArc(start:number, end:number) {
  const point = (angle:number) => [60 + 51 * Math.cos(angle), 60 + 51 * Math.sin(angle)].join(' ')
  return `M ${point(start)} A 51 51 0 ${end-start > Math.PI ? 1 : 0} 1 ${point(end)}`
}

export function WorkloadCoverage({ groups, sources, loading, filters, days, mode, hasIaas=false, group, onGroupChange }: {
  filters?:PulseFilters; days?:HistoryDays; mode?:HistoryMode
  groups: OverviewWorkloadGroup[]
  sources: OverviewInventorySource[]
  loading: boolean
  hasIaas?:boolean
  group?:string|null
  onGroupChange?:(group:PulseSection|null)=>void
}) {
  const { t, formatNumber } = useI18n()
  const present = sections.filter(section => sources.some(source => source.platform === section.platform))
  const active = hasIaas ? present.find(section => section.id === group) : undefined
  const rootLevel = hasIaas && !active
  const sourceReady = (source:OverviewInventorySource) => source.status === 'ready' || source.status === 'partial'
  const available = sources.some(source => (!active || source.platform === active.platform) && sourceReady(source))
  const pending = sources.filter(source => source.status === 'loading').map(source => t(sourceLabel(source.platform)))
  const notes = sources.filter(source => source.message && (!active || source.platform === active.platform))
  const sectionFor = (group:OverviewWorkloadGroup) => pulseSectionForCategory(group.platform,group.id)
  const directoryHref = (source:string|null, category:string|null)=>pulseHref('/overview/workloads',filters,{
    coverage:'protected', days:days?.toString(), mode, source, category, workloadGroup:active?.id,
  })
  const visible = active ? groups.filter(group => sectionFor(group) === active.id) : groups
  const items:ChartItem[] = rootLevel
    ? present.map(section=>({
      id:section.id, label:section.label, section:section.id,
      count:sources.some(source => source.platform === section.platform && sourceReady(source))
        ? groups.reduce((sum,row)=>sum+(sectionFor(row) === section.id ? row.count : 0),0) : null,
    }))
    : [...visible].sort((a,b) => b.count - a.count || a.label.localeCompare(b.label)).map(row=>({
      id:row.id, label:row.label, count:row.count, href:directoryHref(hasIaas ? sectionFor(row) : row.platform,row.id),
    }))
  const total = visible.reduce((sum,row) => sum + row.count, 0)
  const totalLabel = available ? formatNumber(total) : '—'
  const rowList = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const focusAfterChange = useRef<PulseSection|'back'|null>(null)
  function choose(section:PulseSection|null) {
    focusAfterChange.current = section ? 'back' : active?.id ?? null
    onGroupChange?.(section)
  }
  useEffect(()=>{
    const target = focusAfterChange.current
    if (target === 'back' && active) back.current?.focus({preventScroll:true})
    else if (target && !active) rowList.current?.querySelector<HTMLButtonElement>(`button[data-section="${target}"]`)?.focus({preventScroll:true})
    focusAfterChange.current = null
  },[active])

  let angle = -Math.PI / 2
  const segments = items.flatMap(item=>{
    const count = item.count
    if (count === null || count <= 0) return []
    const start = angle
    const span = count / total * 2 * Math.PI
    angle += span
    return [{item, count, path:count === total ? null : ringArc(start,angle - Math.min(span / 2,.022))}]
  })
  return <section className={styles.panel + ' ' + styles.coveragePanel} aria-labelledby="overview-workloads">
    <div className={styles.panelTitle}><Layers3 size={17}/><h2 id="overview-workloads">{t('Protected workloads')}</h2>
      <Popover>
        <PopoverTrigger asChild><button type="button" className={styles.infoButton} aria-label={t('How workloads are counted')}><Info size={16}/></button></PopoverTrigger>
        <PopoverContent align="end" className="space-y-2 text-sm">
          {sources.some(source => source.platform === 'vbr') && <p>{t('VBR counts each workload with retained restore points once across its backups.')}</p>}
          {sources.some(source => source.platform === 'vbm') && <p>{t('Microsoft 365 counts the backed-up users, groups, sites and teams listed in Protected Objects.')}</p>}
        </PopoverContent>
      </Popover>
    </div>
    {active && <div className={styles.coveragePath}>
      <button type="button" ref={back} onClick={()=>choose(null)}><ArrowLeft size={14} aria-hidden="true"/>{t('All workloads')}</button>
      <ChevronRight size={13} aria-hidden="true"/><strong aria-current="true">{t(active.label)}</strong>
    </div>}
    {loading ? <div className={styles.loading}><DataLoading compact status={[t('Reading protected workloads…'), ...pending].join(' · ')}/></div> :
      <div className={styles.coverageBody}>
        <div className={styles.ringColumn}>
          <div className={styles.ring}>
            <svg viewBox="0 0 120 120" aria-hidden="true" focusable="false">
              <circle cx="60" cy="60" r="51" fill="none" stroke="var(--muted)" strokeWidth="7"/>
              {segments.map(({item,count,path})=>{
                const title = <title>{t(item.label) + ' · ' + formatNumber(count)}</title>
                const shape = path ? <path d={path}>{title}</path> : <circle cx="60" cy="60" r="51">{title}</circle>
                const stroke = styleFor(item.id).color
                return <g key={item.id} fill="none" stroke={stroke} strokeWidth="7">
                  {'href' in item ? <Link href={item.href} prefetch={false} tabIndex={-1}>{shape}</Link>
                    : <g onClick={()=>choose(item.section)}>{shape}</g>}
                </g>
              })}
            </svg>
            {available ? <Link className={styles.ringLabel} href={directoryHref(active?.id ?? null,null)} prefetch={false}
              aria-label={t(active?.label ?? 'All workloads') + ' · ' + totalLabel}>
              <strong>{totalLabel}</strong><span>{t('Workloads')}</span>
            </Link> : <div className={styles.ringLabel}><strong>{totalLabel}</strong><span>{t('Workloads')}</span></div>}
          </div>
          {items.length > 0 && <ul className={styles.coverageLegend} aria-label={t('Workload categories')}>
            {items.map(item => <li key={item.id}><ChartControl item={item} onSelect={choose}>
              <i style={{backgroundColor:styleFor(item.id).color}}/>{t(item.label)}
            </ChartControl></li>)}
          </ul>}
        </div>
        <div className={styles.breakdown} ref={rowList}>
          {items.map(item => {
            const {Icon} = styleFor(item.id)
            return <ChartControl key={item.id} className={styles.breakdownRow} item={item} onSelect={choose}>
              <Icon size={16} aria-hidden="true"/><span className={styles.rowLabel}>{t(item.label)}</span>
              <strong>{item.count === null ? '—' : formatNumber(item.count)}</strong>
              {'href' in item ? <ArrowRight size={14} aria-hidden="true"/> : <ChevronRight size={14} aria-hidden="true"/>}
            </ChartControl>
          })}
          {!items.length && <p className={styles.quiet}>{available ? t('No protected workloads reported.') : t('Protected workload counts unavailable.')}</p>}
        </div>
      </div>}
    {notes.length > 0 && <ul className={styles.notes}>{notes.map(source => <li key={source.platform}>
      <strong>{t(sourceLabel(source.platform))}{source.status === 'unavailable' && ' · ' + t('Unavailable')}</strong> · {source.message}
    </li>)}</ul>}
  </section>
}
