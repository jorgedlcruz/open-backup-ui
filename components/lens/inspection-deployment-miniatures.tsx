'use client'
// Open Backup UI v1.5.0

import { useI18n } from '@/components/providers/i18n-provider'
import type { DeploymentLensPreview, InspectionLensPreview } from '@/lib/lens/previews'
import styles from './inspection-deployment-miniatures.module.css'

type InspectionKind = 'protection' | 'jobs'
type Cell = InspectionLensPreview['rows'][number]['cells'][number]
const sampleDates = ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05', '2026-06-06', '2026-06-07']
const inspectionSamples: Record<InspectionKind, Pick<InspectionLensPreview, 'mode' | 'total' | 'rows' | 'dates'>> = {
  protection: { mode: 'points', total: 24, dates: sampleDates, rows: [
    { name: 'WEB-01', cells: ['retained', 'retained', 'retained', 'retained', 'retained', 'retained', 'retained'] },
    { name: 'SQL-01', cells: ['retained', 'retained', 'empty', 'retained', 'retained', 'retained', 'retained'] },
    { name: 'FILES-01', cells: ['retained', 'unknown', 'retained', 'retained', 'empty', 'retained', 'retained'] },
  ] },
  jobs: { mode: 'jobs', total: 12, dates: sampleDates, rows: [
    { name: 'VM-Nightly', cells: ['success', 'warning', 'failed', 'success', 'success', 'success', 'success'] },
    { name: 'SQL-Daily', cells: ['success', 'success', 'success', 'success', 'warning', 'success', 'success'] },
    { name: 'Offsite-Copy', cells: ['empty', 'success', 'empty', 'success', 'empty', 'success', 'running'] },
  ] },
}
const cellLabels: Record<Cell, string> = {
  retained: 'Restore point', success: 'Succeeded', warning: 'Warning', failed: 'Failed',
  running: 'Running', other: 'Other', empty: 'No sessions', unknown: 'Unknown',
}
const cellMarks: Record<Cell, string> = {
  retained: '●', success: '✓', warning: '!', failed: '×', running: '◷', other: '○', empty: '–', unknown: '?',
}

export function InspectionMiniature({ data, kind }: { data: InspectionLensPreview | null; kind: InspectionKind }) {
  const { t, formatDate, formatNumber } = useI18n()
  const { rows, total, dates, mode } = data ?? inspectionSamples[kind]
  const section = mode === 'points' ? t('Restore points') : mode === 'tasks' ? t('Workload sessions') : t('Job sessions')
  const unit = kind === 'jobs' ? t('Jobs') : t('Workloads')
  const dateLabel = (date: string) => formatDate(date, { timeZone: 'UTC', month: 'short', day: 'numeric' })
  return <table className={styles.matrix} aria-label={section}>
    <colgroup><col className={styles.nameColumn} />{dates.map(date => <col key={date} />)}</colgroup>
    <thead><tr><th scope="col"><span className={styles.total}><b>{formatNumber(total)}</b> {unit}</span></th>
      {dates.map(date => <th scope="col" key={date} title={dateLabel(date)}>
        <time dateTime={date} aria-label={dateLabel(date)}>{formatDate(date, { day: 'numeric', timeZone: 'UTC' })}</time>
      </th>)}
    </tr></thead>
    <tbody>{rows.length ? rows.map((row, index) => <tr key={index}>
      <th scope="row" title={row.name}><span className={styles.rowName}>{row.name}</span></th>
      {row.cells.map((state, column) => {
        const label = t(state === 'empty' && mode === 'points' ? 'No retained points' : cellLabels[state])
        return <td key={dates[column]} title={`${row.name} · ${dateLabel(dates[column])} · ${label}`}>
          <span className={styles.cell} data-state={state}><span aria-hidden>{cellMarks[state]}</span><span className="sr-only">{label}</span></span>
        </td>
      })}
    </tr>) : <tr><td colSpan={dates.length + 1} className={styles.empty}>
      {data?.partial ? t('No matching records in the available data.') : t('No matching records')}
    </td></tr>}</tbody>
  </table>
}

const deploymentSample: Pick<DeploymentLensPreview, 'runs' | 'stages'> = {
  runs: 64, stages: [{stage:'Source',runs:13}, {stage:'Proxy',runs:31}, {stage:'Network',runs:4}, {stage:'Target',runs:12}],
}

export function DeploymentMiniature({ data }: { data: DeploymentLensPreview | null }) {
  const { t, formatNumber } = useI18n()
  const { runs, stages } = data ?? deploymentSample
  const maximum = Math.max(0, ...stages.map(stage => stage.runs))
  return <div className={styles.deployment}>
    <div className={styles.runCount}><strong>{formatNumber(runs)}</strong><small>{t('Job runs')}</small></div>
    {maximum ? <div className={styles.histogram} role="group" aria-label={t('Runs reporting each stage as the primary bottleneck.')}>
      <span className={styles.chartTitle}>{t('Primary bottleneck')}</span>
      <div className={styles.columns}>{stages.map(({ stage, runs: count }) => <div className={styles.column} key={stage}
        title={`${t(stage)} · ${t('{count} sessions', { count: formatNumber(count) })}`}>
        <div className={styles.plot}><i className={styles.bar} data-peak={count === maximum} style={{ height: `${100 * count / maximum}%` }} /></div>
        <span className={styles.stageName}>{t(stage)}</span><b>{formatNumber(count)}</b>
      </div>)}</div>
    </div> : <p className={styles.empty}>{runs || data?.partial ? t('No primary bottleneck reported for these runs.') : t('No sessions')}</p>}
  </div>
}
