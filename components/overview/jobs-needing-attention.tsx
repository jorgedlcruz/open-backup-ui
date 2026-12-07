'use client'
// Open Backup UI v1.4.0
import { useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { Pager, Panel } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { DataLoading } from '@/components/ui/data-loading'
import { activitySourceLabel, sourceLabel } from '@/lib/overview/directory'
import { pulseActivityCategories, type PulseFilters } from '@/lib/overview/pulse-filters'
import { compareAttentionJobs } from '@/lib/overview/job-attention'
import { selectHistoryCategories } from '@/lib/overview/summary'
import type { SourceSummary } from './use-pulse-summary'
import styles from './jobs-needing-attention.module.css'
import ops from '@/components/operations/operations.module.css'

const pageSize = 4

export function JobsNeedingAttention({sources, filters, categories = []}: {
  sources: {platform:SourceSummary['platform'];jobHistory:Pick<SourceSummary['jobHistory'],'value'|'pending'|'error'>}[]
  filters?: PulseFilters
  categories?: readonly string[]
}) {
  const {t, formatDate, formatNumber} = useI18n()
  const [page, setPage] = useState(0)
  const summaries = sources.map(({platform, jobHistory}) => {
    const summary = jobHistory.value && selectHistoryCategories(jobHistory.value, filters ? pulseActivityCategories(filters, platform) : categories)
    return {platform, summary, pending:jobHistory.pending, error:jobHistory.error}
  })
  const reported = summaries.flatMap(({summary}) => summary?.available && summary.attention ? [summary.attention] : [])
  const rows = reported.flatMap(part => part.rows).sort(compareAttentionJobs)
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1))
  const failed = reported.reduce((sum, part) => sum + part.failed, 0)
  const warning = reported.reduce((sum, part) => sum + part.warning, 0)
  const pending = summaries.filter(({pending, summary}) => pending && !summary?.attention).map(({platform}) => t(sourceLabel(platform)))
  const notes = summaries.flatMap(({platform, pending, error, summary}) => {
    const messages: string[] = []
    if (error && summary?.attention) messages.push(t('Refresh failed. Showing the previous snapshot.'))
    if (!pending && (!summary?.attention || !summary.available)) messages.push(t('Unavailable'))
    if (summary?.available && !summary.complete) messages.push(t('Counts include the records returned so far.'))
    if (summary?.attention?.unlinked) messages.push(t('{count} sessions have no usable job or session ID.', {count:formatNumber(summary.attention.unlinked)}))
    return messages.map(message => t(sourceLabel(platform)) + ' · ' + message)
  })
  const total = failed + warning
  const stamp = (time: string) => formatDate(time, {month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZone:'UTC', timeZoneName:'short'})
  return <Panel title="Jobs that still need attention" subtitle="Latest success, warning or failure per job in this period." className={styles.panel}>
    {reported.length > 0 && <>
      <div className={styles.counts}>
        <span><i className={ops.danger} aria-hidden="true"/>{t('Failed')} <strong>{formatNumber(failed)}</strong></span>
        <span><i className={ops.warning} aria-hidden="true"/>{t('Warning')} <strong>{formatNumber(warning)}</strong></span>
      </div>
      {rows.length > 0 ? <ul className={styles.jobs}>
        {rows.slice(current * pageSize, (current + 1) * pageSize).map(job =>
          <li key={job.source + ':' + job.jobId}>
            <Link href={job.href} prefetch={false} className={styles.row}>
              <span className={styles.name}>{job.name}</span>
              <span className={ops.badge + ' ' + (job.status === 'failed' ? ops.danger : ops.warning)}>
                {job.consecutiveFailures > 1 ? t('{count} consecutive failures', {count:formatNumber(job.consecutiveFailures)}) : t(job.status === 'failed' ? 'Failed' : 'Warning')}
              </span>
              <span className={styles.meta}>{t(activitySourceLabel(job))} · <time dateTime={job.latestAt}>{stamp(job.latestAt)}</time></span>
              <span className={styles.lastSuccess}>{job.lastSuccessAt
                ? <time dateTime={job.lastSuccessAt}>{t('Last success {value}', {value:stamp(job.lastSuccessAt)})}</time>
                : t('No success recorded in this period')}</span>
              <ArrowUpRight size={14} aria-hidden="true"/>
            </Link>
          </li>)}
      </ul> : <p className={styles.notice}>{t(notes.length || pending.length ? 'No matching records in the available data.' : 'No current job failures or warnings')}</p>}
      {rows.length > pageSize && <Pager page={current} count={rows.length} size={pageSize} onChange={setPage} label="Jobs"/>}
      {total > rows.length && <p className={styles.notice}>{t('Showing {shown} of {total} jobs.', {shown:formatNumber(rows.length), total:formatNumber(total)})}</p>}
    </>}
    {pending.length > 0 && <div className={styles.notice}><DataLoading compact status={[t('Loading records…'), ...pending].join(' · ')}/></div>}
    {!reported.length && !pending.length && <p className={styles.notice}>{t('Unavailable')}</p>}
    {notes.length > 0 && <p className={styles.notice}>{notes.join(' · ')}</p>}
  </Panel>
}
