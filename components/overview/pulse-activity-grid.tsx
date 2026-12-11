'use client'
// Open Backup UI v1.5.0
import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
import { outcomeLabels } from '@/lib/overview/directory'
import type { HistoryMode, HistoryOutcome, HistoryRow } from '@/lib/overview/history'
import { formatOutcomeRate, outcomeRate } from '@/lib/overview/outcome-rate'
import type { DailySummary, OutcomeCounts } from '@/lib/overview/summary'
import styles from './pulse-activity-grid.module.css'

const outcomes = ['success', 'warning', 'failed', 'other'] as const
const filters = ['all', ...outcomes] as const
type OutcomeFilter = typeof filters[number]
type Props = {
  buckets: DailySummary[]
  totals: OutcomeCounts
  mode: HistoryMode
  available: boolean
  complete: boolean
  href: (point: {day: string; outcome?: HistoryOutcome}) => string
}

function countAll(counts: OutcomeCounts) {
  return counts.success + counts.warning + counts.failed + counts.other
}

export function PulseHistoryDayTotals({rows, ...props}: Pick<Props, 'mode' | 'available' | 'complete' | 'href'> & {rows:HistoryRow[]}) {
  const {t} = useI18n()
  const [open, setOpen] = useState(false)
  const summary = useMemo(() => {
    const totals: OutcomeCounts = {success:0, warning:0, failed:0, other:0}
    const buckets = new Map<string, DailySummary>()
    if (open) for (const row of rows) {
      const day = row.startedAt.slice(0,10)
      let bucket = buckets.get(day)
      if (!bucket) {
        bucket = {day, counts:{success:0, warning:0, failed:0, other:0}}
        buckets.set(day, bucket)
      }
      bucket.counts[row.outcome]++
      totals[row.outcome]++
    }
    return {totals, buckets:[...buckets.values()]}
  }, [open, rows])
  return <details className={styles.dailyTotals} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('Daily totals')}</summary>
    {open && <PulseActivityGrid {...props} {...summary}/>}
  </details>
}

export function PulseActivityGrid({buckets, totals, mode, available, complete, href}: Props) {
  const {t, formatDate, formatNumber} = useI18n()
  const [selected, setSelected] = useState<OutcomeFilter>('all')
  const visibleOutcomes = selected === 'all' ? outcomes : [selected]
  const total = countAll(totals)
  const days = buckets.filter(({counts}) => selected === 'all' ? countAll(counts) > 0 : counts[selected] > 0)
    .sort((a,b) => b.day.localeCompare(a.day))
  const modeLabel = t(mode === 'jobs' ? 'Job sessions' : 'Object tasks')
  const emptyMessage = !available ? 'Backup activity is unavailable for this selection.' : !complete
    ? 'No matching records in the available data.' : total ? 'No matching records' : 'No backup activity reported for this period.'

  return <div className={styles.body}>
    <div className={styles.toolbar}>
      <div className={styles.caption}>
        <span>{modeLabel}</span>
        <span>{t('Succeeded or warning')} <strong>{formatOutcomeRate(available ? outcomeRate(totals) : null, formatNumber)}</strong></span>
      </div>
      <div className={styles.filters} role="group" aria-label={t('Outcome')}>
        {filters.map(key => <button key={key} type="button" disabled={!available} aria-pressed={selected === key}
          onClick={() => setSelected(key)}>
          <span>{key !== 'all' && <i data-outcome={key} aria-hidden="true"/>}{t(key === 'all' ? 'All' : outcomeLabels[key])}</span>
          <strong>{available ? formatNumber(key === 'all' ? total : totals[key]) : '—'}</strong>
        </button>)}
      </div>
    </div>
    {available && days.length > 0 ? <div className={styles.scroll} tabIndex={0} role="region" aria-label={t('Backup history')}>
      <table className={styles.table} aria-label={modeLabel} data-filtered={selected !== 'all'}>
        <thead><tr>
          <th scope="col">{t('Day (UTC)')}</th>
          {selected === 'all' && <th scope="col">{t('Total')}</th>}
          {visibleOutcomes.map(outcome => <th scope="col" key={outcome} data-selected={selected === outcome}>{t(outcomeLabels[outcome])}</th>)}
          {selected !== 'all' && <th scope="col">{t('Daily total')}</th>}
          <th scope="col">{t(selected === 'all' ? 'Succeeded or warning' : 'Daily success rate')}</th>
        </tr></thead>
        <tbody>{days.map(({day, counts}) => {
          const date = formatDate(day, {dateStyle:'medium', timeZone:'UTC'})
          const dayTotal = countAll(counts)
          return <tr key={day}>
            <th scope="row"><Link prefetch={false} href={href(selected === 'all' ? {day} : {day,outcome:selected})}>
              <time dateTime={day}>{date}</time>
            </Link></th>
            {selected === 'all' && <td><Link prefetch={false} href={href({day})} aria-label={date + ' · ' + t('Total') + ' · ' + formatNumber(dayTotal)}>
              {formatNumber(dayTotal)}</Link></td>}
            {visibleOutcomes.map(outcome => <td key={outcome} data-selected={selected === outcome}>
              {counts[outcome] > 0 ? <Link prefetch={false} href={href({day,outcome})}
                aria-label={date + ' · ' + t(outcomeLabels[outcome]) + ' · ' + formatNumber(counts[outcome])}>
                {formatNumber(counts[outcome])}</Link> : <span className={styles.zero}>{formatNumber(0)}</span>}
            </td>)}
            {selected !== 'all' && <td>{formatNumber(dayTotal)}</td>}
            <td><div className={styles.rate}>
              <span>{formatOutcomeRate(outcomeRate(counts),formatNumber)}</span>
              <span className={styles.track} aria-hidden="true">{outcomes.filter(key=>counts[key]>0).map(key =>
                <i key={key} data-outcome={key} style={{flexGrow:counts[key]}}/>)}</span>
            </div></td>
          </tr>
        })}</tbody>
      </table>
    </div> : <p className={styles.empty} role="status">{t(emptyMessage)}</p>}
  </div>
}
