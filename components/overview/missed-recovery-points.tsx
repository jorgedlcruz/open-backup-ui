'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Panel } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { sourceLabel } from '@/lib/overview/directory'
import { pulseHref, type PulseFilters } from '@/lib/overview/pulse-filters'
import type { HistoryDays, HistoryMode, HistorySource } from '@/lib/overview/history'
import styles from './pulse-detail.module.css'

export function MissedRecoveryPoints({directory,filters,days,mode}: {filters?:PulseFilters; days?:HistoryDays; mode?:HistoryMode; directory: { overdue: number; awaitingFirst: number; unknown: number; available: boolean; loading: boolean; pendingSources: HistorySource[]; unavailableSources: HistorySource[]; warnings: string[] }}) {
  const {t,formatNumber} = useI18n()
  const workloadsHref = (status:string)=>pulseHref('/overview/workloads',filters,{status,days:days?.toString(),mode})
  const unknown = directory.unknown
  const waiting = directory.awaitingFirst > 0
  return <Panel title="Missed recovery points" subtitle="Workloads whose next scheduled backup is overdue or that have no retained backup yet." className={styles.missedBox} action={<Link href={workloadsHref('missed')} className={styles.link} prefetch={false}>{t('View workloads')}<ArrowRight size={14}/></Link>}>
    {directory.loading ? <div className={styles.missedBody}><DataLoading compact status={[t('Checking recovery points…'), ...directory.pendingSources.map(source => t(sourceLabel(source)))].join(' · ')}/></div> : <>
      <div className={styles.missedBody}>{(['overdue','awaiting-first'] as const).map(status =>
        <Link key={status} href={workloadsHref(status)} className={styles.missedLink} prefetch={false}>
          <span>{t(status === 'overdue' ? 'Overdue' : 'Awaiting first backup')}</span>
          <strong>{directory.available ? formatNumber(status === 'overdue' ? directory.overdue : directory.awaitingFirst) : '—'}</strong><ArrowRight size={14}/>
        </Link>)}</div>
      {directory.unavailableSources.length > 0 && <p className={styles.missedNote}><strong>{directory.unavailableSources.map(source => t(sourceLabel(source))).join(' + ')}</strong> · {t('Unavailable')}</p>}
      {unknown > 0 && <p className={styles.missedNote}><Link className={styles.link} href={workloadsHref('unknown')} prefetch={false}>{t('Recovery schedule or evidence unknown for {count} workloads.', {count:formatNumber(unknown)})}</Link></p>}
      {waiting && <p className={styles.missedNote}>{t('Awaiting first backup means a workload is assigned to a job and has no known retained backup. The source does not report when it was added.')}</p>}
      {!!directory.warnings.length && <details className={styles.missedNote}><summary>{t('Data coverage notes')}</summary><ul>{directory.warnings.map(note => <li key={note}>{note}</li>)}</ul></details>}
    </>}
  </Panel>
}
