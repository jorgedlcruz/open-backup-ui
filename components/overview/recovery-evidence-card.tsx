'use client'
// Open Backup UI v1.4.0
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, CircleCheck, Download, Eye, History } from 'lucide-react'
import { Pager, Panel } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { DataLoading } from '@/components/ui/data-loading'
import { veeamApi } from '@/lib/api/veeam-client'
import { ApplicationRequestError } from '@/lib/api/application-request'
import { recoveryCenterLabel } from '@/lib/recovery-center/presentation'
import { recoverySessionReference } from '@/lib/vbm-recovery/presentation'
import { activitySourceLabel, sourceLabel } from '@/lib/overview/directory'
import type { HistoryDays, HistorySource } from '@/lib/overview/history'
import { pulseDataPlatforms, type PulseFilters } from '@/lib/overview/pulse-filters'
import { microsoft365SessionMetric, recoveryMetrics, selectRecoveryEvidence, type RecoveryEvidence, type RecoveryEvidenceRow, type RecoveryEvidenceView } from '@/lib/overview/recovery-evidence'
import styles from './recovery-evidence-card.module.css'

type EvidenceResponse = { key: string; data?: RecoveryEvidence; error?: string }
export type RecoverySourceState = { source: HistorySource; retry?: () => void } & Partial<EvidenceResponse>
const tabs: Record<RecoveryEvidenceView, string> = {
  results:'Recovery results', 'vbm-sessions':'Microsoft 365 restore sessions', preview:'Previews', download:'Downloads',
}
const kinds = {
  'vm-verified':'SureBackup passed', 'item-restored':'Item restored',
  'recovery-session':'Recovery session',
  preview:'Item preview opened', download:'Original download opened',
}
const pageSize = 5

export function useRecoverySource(source: HistorySource, scope: string | null, days: HistoryDays, revision: number, manualRefresh: number): RecoverySourceState | null {
  const lastManualRefresh = useRef(manualRefresh)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt(value => value + 1), [])
  const key = scope && JSON.stringify([scope, days, revision, attempt])
  const [response, setResponse] = useState<EvidenceResponse>()
  useEffect(() => {
    const refresh = lastManualRefresh.current !== manualRefresh
    lastManualRefresh.current = manualRefresh
    if (!key) { setResponse(undefined); return }
    const controller = new AbortController()
    veeamApi.getRecoveryEvidence(source, days, controller.signal, refresh)
      .then(data => { if (!controller.signal.aborted) setResponse({key, data}) })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResponse({
          key, error: error instanceof ApplicationRequestError ? error.message : 'Unavailable',
        })
      })
    return () => controller.abort()
  }, [source, key, days, manualRefresh])
  return key ? {source, retry, ...(response?.key === key ? response : {})} : null
}

function EvidenceList({rows}: {rows: RecoveryEvidenceRow[]}) {
  const {t, formatDate, formatNumber} = useI18n()
  const [page, setPage] = useState(0)
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1))
  return <>
    <table className={styles.table}>
      <thead><tr><th scope="col">{t('Name')}</th><th scope="col">{t('Activity')}</th>
        <th scope="col">{t('Time')} · UTC</th><th scope="col">{t('Session')}</th></tr></thead>
      <tbody>{rows.slice(current * pageSize, (current + 1) * pageSize).map(row => {
        const Action = row.kind === 'preview' ? Eye : row.kind === 'download' ? Download : row.kind === 'recovery-session' ? History : CircleCheck
        const label = row.sessionType ? recoveryCenterLabel(t, row.sessionType) : t(kinds[row.kind])
        const reference = row.sessionId && recoverySessionReference(row.sessionId)
        return <tr key={row.source + '/' + row.id}>
          <th scope="row" className={styles.name}>{row.name}
            {(reference || row.workload || row.itemType) && <small>
              {reference && <><code title={t('Session ID') + ' · ' + row.sessionId}>{reference}</code>{(row.workload || row.itemType) && ' · '}</>}
              {[row.workload, row.itemType].filter(Boolean).join(' · ')}
            </small>}
            {row.location && <small>{t('Source')} · {row.location}</small>}
            {row.reportedPath && <small>{t('Path')} · {row.reportedPath}</small>}
            {row.destination && <small>{t('Destination')} · {row.destination}</small>}
            {row.reportedRestoredCount !== undefined && <small>{t('Restored items')} · {formatNumber(row.reportedRestoredCount)}</small>}
          </th>
          <td className={styles.activity}><span><Action size={14} aria-hidden="true"/>{label}</span><small>{[t(activitySourceLabel(row)), row.status && recoveryCenterLabel(t, row.status)].filter(Boolean).join(' · ')}</small></td>
          <td className={styles.date}><time dateTime={row.at}>{formatDate(row.at, {year:'numeric', month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZone:'UTC'})}</time>
            {row.timeBasis === 'session-end' && <small>{t('End time')}</small>}
            {row.timeBasis === 'session-start' && <small>{t('Start time')}</small>}
          </td>
          <td className={styles.link}><Link href={row.href} prefetch={false} aria-label={[t('View session'), row.name, reference].filter(Boolean).join(' · ')}>
            {t('View session')}<ArrowUpRight size={14} aria-hidden="true"/>
          </Link></td>
        </tr>
      })}</tbody>
    </table>
    {rows.length > pageSize && <Pager page={current} count={rows.length} size={pageSize} onChange={setPage} label="Records"/>}
  </>
}

type EvidenceScope = { days: HistoryDays; filters: PulseFilters }
type Metric = ReturnType<typeof recoveryMetrics>[number]

function MetricValue({metric}: {metric: Metric}) {
  const {t, formatNumber} = useI18n()
  return <><strong>{metric.count === undefined ? '—' : formatNumber(metric.count)}</strong>
    {metric.partial && <small>{t('Partial')}</small>}</>
}

function EvidenceBody({sources, view, days, filters, showSessionTotal = false}: EvidenceScope & {
  sources: RecoverySourceState[]; view: RecoveryEvidenceView; showSessionTotal?: boolean
}) {
  const {t, formatNumber} = useI18n()
  const selected = sources.map(part => ({...part, selected: part.data && selectRecoveryEvidence(part.data, view, filters)}))
  const rows = selected.flatMap(part => part.selected?.rows ?? []).sort((a,b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  const waiting = sources.filter(part => !part.data && !part.error)
  const hasData = sources.some(part => part.data)
  const notes = selected.flatMap(part => (part.selected?.warnings ?? [])
    .map(message => t(sourceLabel(part.source)) + ' · ' + t(message)))
  const failed = sources.filter(part => part.error)
  const metrics = selected.flatMap(part => recoveryMetrics(part.source, part.selected, filters).filter(metric => {
    if (part.source === 'vbm' && metric.kind === 'recovery-session') return showSessionTotal
    return view === 'results'
  }))
  return <>
    {metrics.length > 0 && <ul className={styles.totals} aria-label={t('Recovery results')}>
      {metrics.map(metric => <li key={metric.label}><span>{t(metric.label)}</span><MetricValue metric={metric}/></li>)}
    </ul>}
    {(view === 'preview' || view === 'download') && <p className={styles.note}>{t('Preview and download history covers up to 500 reads per session from the last 24 hours.')}</p>}
    {rows.length > 0 ? <EvidenceList key={JSON.stringify([view, days, filters.platforms, filters.categories, filters.allCategories])} rows={rows}/>
      : !waiting.length && !failed.length && <p className={styles.note}>{t(hasData ? 'No matching records in the available data.' : 'No matching results')}</p>}
    {failed.map(part => <div className={styles.note + ' ' + styles.sourceError} key={part.source}>
      <span>{t(sourceLabel(part.source))} · {t(part.error || 'Unavailable')}</span>
      {part.source === 'vbm' && <Link href="/vbm/recovery-center" prefetch={false}>{t('Open Microsoft 365 Recovery Center')} <ArrowUpRight size={14} aria-hidden="true"/></Link>}
      {part.retry && <button type="button" onClick={part.retry} aria-label={t('Retry') + ' · ' + t(sourceLabel(part.source))}>{t('Retry')}</button>}
    </div>)}
    {!!waiting.length && <div className={styles.note}><DataLoading compact status={[t('Loading records…'), ...waiting.map(part => t(sourceLabel(part.source)))].join(' · ')}/></div>}
    {!!notes.length && <details className={styles.notes}>
      <summary>{t('Data coverage notes')} ({formatNumber(notes.length)})</summary><ul>{notes.map(message => <li key={message}>{message}</li>)}</ul>
    </details>}
  </>
}

export function Microsoft365RecoverySessions({source, filters, days}: EvidenceScope & {source: RecoverySourceState}) {
  return <div className={styles.sessions}>
    <EvidenceBody sources={[source]} view="vbm-sessions" filters={filters} days={days} showSessionTotal/>
  </div>
}

export function RecoveryEvidenceCard({vbr, cloud, days, filters, revision, manualRefresh}: EvidenceScope & {
  vbr: string | null; cloud: RecoverySourceState | null; revision: number; manualRefresh: number
}) {
  const {t} = useI18n()
  const [requestedView, setView] = useState<RecoveryEvidenceView>('results')
  const platforms = pulseDataPlatforms(filters)
  const backup = useRecoverySource('vbr', platforms.includes('vbr') ? vbr : null, days, revision, manualRefresh)
  const view = cloud ? requestedView : 'results'
  const sources = (view === 'results' ? [backup, cloud] : [cloud]).filter((part): part is RecoverySourceState => !!part)
  return <Panel title="Recovery evidence" className={styles.card}>
    {cloud && <div className={styles.toolbar} role="group" aria-label={t('Activity type')}>
      {(Object.keys(tabs) as RecoveryEvidenceView[]).map(tab => <button key={tab} type="button" aria-pressed={view === tab} onClick={() => setView(tab)}>
        {t(tabs[tab])}
        {tab === 'vbm-sessions' && <MetricValue metric={microsoft365SessionMetric(cloud.data, filters)}/>}
      </button>)}
    </div>}
    <EvidenceBody sources={sources} view={view} filters={filters} days={days}/>
  </Panel>
}
