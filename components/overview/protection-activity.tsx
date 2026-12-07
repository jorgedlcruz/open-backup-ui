'use client'
// Open Backup UI v1.4.0
import { useMemo, type CSSProperties, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight, CalendarDays, Info } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { DataLoading } from '@/components/ui/data-loading'
import type { HistoryCoverage, HistoryDays, HistoryMode, HistoryOutcome as Outcome, HistoryRow, HistorySource } from '@/lib/overview/history'
import type { DailySummary, PulseHistorySummary } from '@/lib/overview/summary'
import { pulseActivityCategories, pulseHref, pulseSectionForCategory, pulseSectionLabel, selectedPulsePlatforms, type PulseFilters } from '@/lib/overview/pulse-filters'
import { sourceLabel } from '@/lib/overview/directory'
import { formatOutcomeRate, meetsOutcomeTarget, outcomeRate } from '@/lib/overview/outcome-rate'
import { OutcomeTargetControl, useOutcomeTarget } from './outcome-target'
import { PulseHistoryDetails, PulseHistoryMark } from './pulse-history-details'
import rates from './outcome-rate.module.css'
import styles from './overview.module.css'

const outcomes = ['success', 'warning', 'failed', 'other'] as const
const labels = { success: 'Succeeded', warning: 'Warning', failed: 'Failed', other: 'Other' }
const colors = {
  success: 'var(--ops-chart-success, #319d7b)',
  warning: 'var(--ops-chart-warning, #df9b31)',
  failed: 'var(--ops-chart-danger, #d45c60)',
  other: 'var(--muted-foreground)',
}
type ActivitySummary = PulseHistorySummary & {
  sourceDays?: Partial<Record<HistorySource,DailySummary[]>>
  asOf?: Partial<Record<HistorySource,string>>; typeUnavailable?: HistorySource[]
  throughDay?: string; sourceAvailability: HistoryCoverage; loading: boolean; pendingSources: HistorySource[]
}
type Selection = { day: string; outcome?: Outcome }
const DAY = 86_400_000
function zeroCounts(): Record<Outcome, number> {
  return { success: 0, warning: 0, failed: 0, other: 0 }
}

function calendarWindow(reportedDays: DailySummary[], windowDays: number, lastDay: string) {
  const last = Date.parse(lastDay)
  const buckets: DailySummary[] = Array.from({ length: windowDays }, (_, i) => ({
    day: new Date(last - (windowDays - i - 1) * DAY).toISOString().slice(0, 10),
    counts: zeroCounts(),
  }))
  const byDay = new Map(buckets.map(bucket => [bucket.day, bucket]))
  const totals = zeroCounts()
  for (const {day, counts} of reportedDays) {
    const bucket = byDay.get(day)
    if (!bucket) continue
    for (const outcome of outcomes) {
      bucket.counts[outcome] += counts[outcome]
      totals[outcome] += counts[outcome]
    }
  }
  return { buckets, totals }
}

export function ProtectionActivity({ coverage, missedPoints, attention, activitySwitch, recoverySessions, history, filters, days, mode, historyRows }: {
  coverage: ReactNode; missedPoints: ReactNode; attention: ReactNode; history: ActivitySummary
  filters?: PulseFilters; days: HistoryDays; mode: HistoryMode
  activitySwitch?: ReactNode; recoverySessions?: ReactNode; historyRows?:HistoryRow[]
}) {
  const { t, formatDate, formatNumber } = useI18n()
  const {target,save} = useOutcomeTarget()
  const lastDay = history.throughDay ?? new Date().toISOString().slice(0,10)
  const { buckets, totals } = useMemo(() => calendarWindow(history.days, days === 1 ? 2 : days, lastDay), [history.days, days, lastDay])
  const historyHref = (selection?:Selection) => pulseHref('/overview/history', filters, {
    mode, days:String(days), day:selection?.day, outcome:selection?.outcome,
    vbrAsOf:history.asOf?.vbr, vbmAsOf:history.asOf?.vbm,
  })
  const total = outcomes.reduce((sum, key) => sum + totals[key], 0)
  const waiting = history.loading
  const available = history.available
  const name = t(mode === 'jobs' ? 'Job sessions' : 'Object tasks')
  const loadingMessage = [t('Reading backup activity…'), ...history.pendingSources.map(source => t(sourceLabel(source)))].join(' · ')
  const contributingSources = (['vbr', 'vbm'] as const)
    .filter(source => ['available', 'partial'].includes(history.sourceAvailability[source] ?? ''))
  const reporting = contributingSources.flatMap(source => {
    if (source !== 'vbr' || !filters?.hasIaas) return [t(sourceLabel(source))]
    const selected = !filters.allCategories ? filters.categories.filter(id=>id.startsWith('vbr-')).map(id=>pulseSectionForCategory('vbr',id))
      : filters.allPlatforms ? ['datacenter','iaas'] : selectedPulsePlatforms(filters,true)
    return (['datacenter','iaas'] as const).filter(section=>selected.includes(section)).map(section=>t(pulseSectionLabel(section)))
  }).join(' + ')
  const rate = available ? outcomeRate(totals) : null
  const unavailable = (['vbr', 'vbm'] as const)
    .filter(source => history.sourceAvailability[source] === 'unavailable' && !history.typeUnavailable?.includes(source)).map(source => t(sourceLabel(source)))
  const dateLabel = (day: string) => formatDate(day, { month:'short', day:'numeric', timeZone:'UTC' })
  const firstDay = new Date(buckets[0].day)
  const weekdayOffset = (firstDay.getUTCDay() + 6) % 7
  const calendarRows = Math.ceil((weekdayOffset + buckets.length) / 7)
  const weekStart = firstDay.getTime() - weekdayOffset * DAY
  const coverageNotice = unavailable.length > 0 || !!history.typeUnavailable?.length || !history.complete
  return <PulseHistoryDetails platforms={filters?.platforms ?? contributingSources} historyHref={historyHref} days={days} mode={mode} sources={contributingSources} sourceDays={history.sourceDays}
    sourceCategories={filters?.allCategories ? Object.fromEntries(contributingSources.map(source=>[source,pulseActivityCategories(filters,source)])) : undefined}
    categories={filters?.allCategories ? [] : (filters?.categories ?? [])} asOf={history.asOf ?? {}} target={target} historyRows={historyRows}>
    <div className={styles.dashboard}>
    {coverage}
    <section className={styles.panel + ' ' + styles.dailyPanel} aria-labelledby="overview-daily"
      data-density={calendarRows > 3 ? 'compact' : 'regular'}
      style={{'--pulse-calendar-rows':calendarRows} as CSSProperties}>
      <div className={styles.panelTitle}><CalendarDays size={17}/><h2 id="overview-daily">{t('Daily outcomes')}</h2>
        <span className={styles.range}>{days === 1 ? t('Last 24 hours') : t('{count} days', {count:days})}</span>
        {!recoverySessions && <><OutcomeTargetControl target={target} save={save}/>
        <Popover>
          <PopoverTrigger asChild><button type="button" className={rates.coverageButton} data-notice={coverageNotice} aria-label={t('Data coverage')}>
            <Info size={16}/>{unavailable.length > 0 && <span className="sr-only">{unavailable.join(' + ')} · {t('Unavailable')}</span>}
          </button></PopoverTrigger>
          <PopoverContent align="end" className="space-y-2 text-sm">
            <strong>{t('Data coverage')}</strong>
            {reporting && <p>{reporting} · {name}</p>}
            {!!history.typeUnavailable?.length && <p>{history.typeUnavailable.map(source => t(sourceLabel(source))).join(' + ')} · {t('Workload type unavailable')}</p>}
            {unavailable.length > 0 && <p>{unavailable.join(' + ')} · {t('Unavailable')}</p>}
            {history.warnings.map(note => <p key={note}>{t(note)}</p>)}
            {!history.complete && available && !history.warnings.length && <p>{t('Counts include the records returned so far.')}</p>}
            {mode === 'jobs' && history.sourceAvailability.vbr && <>
              <p>{t('Pulse counts VBR protection runs when the job links to a workload through its configuration or backup records.')}</p>
              <Link className="text-primary underline" href="/vbr/sessions">{t('VBR Sessions')}</Link>
            </>}
          </PopoverContent>
        </Popover></>}
      </div>
      {activitySwitch}
      {recoverySessions || <>{waiting ? <div className={styles.loading}><DataLoading compact status={loadingMessage}/></div> : <div className={styles.dailyBody}>
        <div className={rates.headline}><div className={styles.dailyCount}><strong>{available ? formatNumber(total) : '—'}</strong>
          <div><span>{name}</span>{reporting && <small>{reporting}</small>}</div></div>
          <div className={rates.rate}><span>{t('Succeeded or warning')}</span><strong>{formatOutcomeRate(rate,formatNumber)}</strong>
            <small>{t('Failed')} · {formatOutcomeRate(rate === null ? null : 100 - rate,formatNumber)}</small></div>
        </div>
        <div className={styles.metrics}>
          {outcomes.map(key => <div key={key}><span className={styles.status}><i style={{backgroundColor:colors[key]}}/>{t(labels[key])}</span>
            <strong>{available ? formatNumber(totals[key]) : '—'}</strong></div>)}
        </div>
        <div className={styles.calendar} role="group" aria-label={t('Daily success rate') + ' · UTC'}>
          {Array.from({length:7}, (_,weekday) => <span key={weekday} className={styles.weekday} aria-hidden="true">
            {formatDate(weekStart + weekday * DAY, {weekday:'short', timeZone:'UTC'})}
          </span>)}
          {buckets.map((bucket, index) => {
            const { counts } = bucket
            const dayRate = available ? outcomeRate(counts) : null
            const met = meetsOutcomeTarget(dayRate,target)
            const hasActivity = outcomes.some(outcome => counts[outcome] > 0)
            const breakdown = outcomes.map(outcome => t(labels[outcome]) + ' ' + formatNumber(counts[outcome])).join(' · ')
            const detail = !available ? t('Unavailable') : hasActivity ? breakdown : t(history.complete ? 'No activity reported for this day.' : 'History is incomplete for this day.')
            const rateText = formatOutcomeRate(dayRate,formatNumber)
            const rateLabel = available && hasActivity ? t('Daily success rate') + ' ' + (dayRate === null ? t('Unavailable') : rateText) : ''
            const label = [formatDate(bucket.day,{dateStyle:'full',timeZone:'UTC'}),rateLabel,detail,met === null ? '' : t(met ? 'Target met' : 'Below target')].filter(Boolean).join(' · ')
            const style = {gridColumnStart:index === 0 ? weekdayOffset + 1 : undefined, '--day-color': met === null ? undefined : met ? colors.success : colors.failed} as CSSProperties
            return <PulseHistoryMark key={bucket.day} bucket={bucket} available={available} complete={history.complete} label={label}
              className={styles.day} style={style} href={available && hasActivity ? historyHref({day:bucket.day}) : undefined}>
              <time dateTime={bucket.day}>{formatDate(bucket.day,{day:'numeric',timeZone:'UTC'})}</time>
              <strong>{rateText}</strong>
            </PulseHistoryMark>
          })}
        </div>
      </div>}
      <div className={styles.dates}>
        <span>{dateLabel(buckets[0].day)} – {dateLabel(lastDay)} · UTC</span>
        <Link href={historyHref()} prefetch={false} className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline">
          {t(mode === 'jobs' ? 'View sessions' : 'View tasks')}<ArrowRight size={14} aria-hidden="true"/>
        </Link>
      </div></>}
    </section>
    {attention}
    {missedPoints}
    </div>
  </PulseHistoryDetails>
}
