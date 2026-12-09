'use client'
// Open Backup UI v1.5.0
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { DatabaseBackup, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/components/providers/i18n-provider'
import { parseHistoryQuery, unsupportedVbmObjects, type HistoryCoverage } from '@/lib/overview/history'
import { sourceLabel } from '@/lib/overview/directory'
import { useCacheInterval } from '@/lib/cache/use-cache-interval'
import { pulseHasIaas, type OverviewInventorySource } from '@/lib/overview/inventory'
import { selectHistoryCategories, selectMissedCategories, type PulseSnapshots } from '@/lib/overview/summary'
import { pulseActivityCategories, pulseDataPlatforms, readPulseFilters } from '@/lib/overview/pulse-filters'
import { microsoft365SessionMetric } from '@/lib/overview/recovery-evidence'
import { PulseFilterBar } from './pulse-filter-bar'
import { usePulseQuery } from './pulse-query'
import { useSourceInventory, useSourceSummary, type SourceSummary } from './use-pulse-summary'
import { MissedRecoveryPoints } from './missed-recovery-points'
import { JobsNeedingAttention } from './jobs-needing-attention'
import { RecoveryHorizonCard } from './recovery-horizon-card'
import { Microsoft365RecoverySessions, RecoveryEvidenceCard, useRecoverySource } from './recovery-evidence-card'
import { WorkloadCoverage } from './workload-coverage'
import { ProtectionActivity } from './protection-activity'
import styles from './overview.module.css'
import ops from '@/components/operations/operations.module.css'

function SourceFreshness({source, hasIaas}: {source: SourceSummary; hasIaas:boolean}) {
  const {t, formatDate, formatNumber} = useI18n()
  const parts = [
    {label: t('Protected workloads'), ...source.inventory},
    ...(source.activityEnabled ? [{label: t('Missed recovery points'), ...source.missed}] : []),
    ...(source.activityEnabled && source.supportsHistory ? [{label: t('Daily outcomes'), ...source.history}] : []),
    ...(source.activityEnabled && source.history !== source.jobHistory ? [{label: t('Jobs that still need attention'), ...source.jobHistory}] : []),
  ]
  const stamps = parts.flatMap(part => part.updatedAt ? [part.updatedAt] : []).sort()
  // Use the oldest displayed metric so a fast response cannot make an older card look current.
  const updated = stamps[0]
  const failed = parts.filter(part => part.error)
  const dateLabel = (time: string) => formatDate(time, {
    year:'numeric', month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit', timeZone:'UTC', timeZoneName:'short',
  })
  const paging = source.activityEnabled ? source.history.paging : undefined
  const details = parts.map(part => [part.label, part.updatedAt && dateLabel(part.updatedAt), part.error].filter(Boolean).join(' · ')).join('\n')
  return <li data-pulse-source={source.platform} title={details} className="flex flex-wrap items-baseline gap-x-1.5">
    <strong className="text-foreground">{source.platform === 'vbr' && hasIaas ? 'VBR' : t(sourceLabel(source.platform))}</strong>
    {updated && <span>{t('Last updated')} <time dateTime={updated}>{dateLabel(updated)}</time></span>}
    {failed.length > 0 && <span className="text-foreground">{failed.some(part => part.updatedAt) ? t('Refresh failed. Showing the previous snapshot.') : t('Unavailable')}</span>}
    {paging?.hasMore ? <span>{t(paging.preparing ? 'Matching workload jobs… {count} checked.' : 'Reading history… {count} records checked.', {count:formatNumber(paging.scanned)})}</span>
      : source.refreshing && <span>{t('Refreshing…')}</span>}
    {paging && !paging.hasMore && <span>{t('History refresh incomplete.')}</span>}
  </li>
}

export function ProtectionOverview({vbr, vbm, initial, refreshMs}: {vbr: string | null; vbm: string | null; initial: PulseSnapshots; refreshMs:number}) {
  const {t, formatNumber} = useI18n()
  const {query, update} = usePulseQuery()
  const {days, mode} = parseHistoryQuery(query) ?? {days:14, mode:'jobs'}
  const [refreshRequest, setUpdate] = useState({revision:0,manualFor:''})
  const {intervalMs:ttlMs, readInterval} = useCacheInterval(refreshMs)
  const {revision} = refreshRequest
  const [manualRefresh, setManualRefresh] = useState(0)
  const configured = (['vbr','vbm'] as const).filter(source => source === 'vbr' ? !!vbr : !!vbm)
  const selection = JSON.stringify([query.get('source'),query.get('category'),mode,days])
  const policy = {revision,ttlMs,manual:refreshRequest.manualFor === selection}
  const backupInventory = useSourceInventory('vbr', !!vbr, initial.vbr, policy)
  const cloudInventory = useSourceInventory('vbm', !!vbm, initial.vbm, policy)
  const hasIaas = pulseHasIaas(backupInventory.inventory.value)
  const filters = readPulseFilters(query, configured, hasIaas)
  const eligible = pulseDataPlatforms(filters)
  const backup = useSourceSummary(backupInventory, eligible.includes('vbr'), mode, days, policy)
  const cloud = useSourceSummary(cloudInventory, eligible.includes('vbm'), mode, days, policy)
  const recoveryCloud = useRecoverySource('vbm', eligible.includes('vbm') ? vbm : null, days, revision, manualRefresh)
  const showRestoreSessions = !!recoveryCloud && query.get('activity') === 'm365-restores'
  const restoreMetric = microsoft365SessionMetric(recoveryCloud?.data, filters)
  const connected = [backup, cloud].filter((source): source is SourceSummary => !!source)
  const selected = connected.filter(source => source.activityEnabled)
  const refreshing = connected.some(source => source.refreshing)
  const earliestExpiry = Math.min(...connected.flatMap(source =>
    [source.inventory,source.missed,source.jobHistory,source.history].flatMap(part=>part.nextRefreshAt === undefined ? [] : [part.nextRefreshAt])))
  const sources = selected.map(source => {
    const categories = pulseActivityCategories(filters,source.platform)
    const history = source.history.value && selectHistoryCategories(source.history.value, categories)
    const missed = source.missed.value && selectMissedCategories(source.missed.value, categories)
    return {...source,
      missingType: !!source.history.value?.available && history?.available === false,
      history: {...source.history, value:history, loading:source.history.pending && !history},
      missed: {...source.missed, value:missed, loading:source.missed.pending && !missed},
    }
  })

  useEffect(() => {
    if (refreshing || !Number.isFinite(earliestExpiry)) return
    const controller = new AbortController()
    let pending = false
    // A different browser or operator may have changed the app-wide interval since this page opened.
    async function checkPolicy() {
      if (pending || document.hidden || Date.now() < earliestExpiry) return
      pending = true
      const interval = await readInterval(controller.signal) ?? ttlMs
      pending = false
      if (!controller.signal.aborted && interval === ttlMs) setUpdate(value=>({revision:value.revision+1,manualFor:''}))
    }
    const timer = window.setTimeout(checkPolicy, Math.max(0,earliestExpiry-Date.now()) + 25)
    document.addEventListener('visibilitychange',checkPolicy)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange',checkPolicy)
      controller.abort()
    }
  },[earliestExpiry,refreshing,ttlMs,readInterval])

  const inventorySources: OverviewInventorySource[] = connected.map(({platform, inventory}) => ({
    platform,
    status: inventory.value ? (inventory.value.complete ? 'ready' : 'partial') : inventory.loading ? 'loading' : 'unavailable',
    message: inventory.error ?? inventory.value?.message,
    previousInventoryAt: inventory.value?.previousInventoryAt,
  }))
  const groups = connected.flatMap(source => source.inventory.value?.groups ?? [])
  const missed = sources.flatMap(source => source.missed.value ? [source.missed.value] : [])
  const directory = {
    overdue: missed.reduce((sum, part) => sum + part.overdue, 0),
    awaitingFirst: missed.reduce((sum, part) => sum + part.awaitingFirst, 0),
    unknown: missed.reduce((sum, part) => sum + part.unknown, 0),
    available: missed.length > 0,
    loading: sources.some(source => source.missed.loading),
    pendingSources: sources.filter(source => source.missed.loading).map(source => source.platform),
    unavailableSources: sources.filter(source => !source.missed.value && !source.missed.pending).map(source => source.platform),
    warnings: sources.flatMap(({platform, missed}) => [
      ...(missed.value?.warnings ?? []), ...(missed.error ? [missed.error] : []),
    ].map(warning => t(sourceLabel(platform)) + ' · ' + t(warning))),
  }
  const sourceAvailability: HistoryCoverage = {}
  for (const {platform, history} of sources) {
    if (history.value?.available) sourceAvailability[platform] = history.value.complete ? 'available' : 'partial'
    else if (!history.pending) sourceAvailability[platform] = 'unavailable'
  }
  const history = {
    days: sources.flatMap(source => source.history.value?.days ?? []),
    sourceDays: Object.fromEntries(sources.map(source=>[source.platform,source.history.value?.days ?? []])),
    available: sources.some(source => source.history.value?.available),
    complete: sources.every(source => source.history.value?.complete),
    warnings: sources.flatMap(source => !source.supportsHistory ? unsupportedVbmObjects.warnings :
      [...(source.history.value?.warnings ?? []), ...(source.history.error ? [t(sourceLabel(source.platform)) + ' · ' + source.history.error] : [])]),
    loading: sources.some(source => source.history.loading),
    pendingSources: sources.filter(source => source.history.loading).map(source => source.platform),
    sourceAvailability,
    typeUnavailable: sources.filter(source => source.missingType).map(source => source.platform),
    asOf: Object.fromEntries(sources.filter(source => source.history.value?.available && source.history.updatedAt).map(source => [source.platform, source.history.updatedAt])),
    throughDay: sources.flatMap(source => source.history.updatedAt ? [source.history.updatedAt.slice(0, 10)] : []).sort().at(-1),
  }

  return <main className={ops.console + ' ' + styles.pulseConsole}>
    <header className={styles.header}>
      <div><h1>{t('Protection Pulse')}</h1>
        <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
          {connected.map(source => <SourceFreshness key={source.platform} source={source} hasIaas={hasIaas}/>)}
        </ul>
      </div>
      {connected.length > 0 && <Button variant="outline" size="sm" disabled={refreshing} onClick={() => { setUpdate(value=>({revision:value.revision+1,manualFor:selection})); setManualRefresh(value => value + 1) }}>
        <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''}/>{t('Refresh')}
      </Button>}
    </header>
    {configured.length === 0 ? <section className={styles.emptyPanel}>
      <DatabaseBackup size={28}/><h2>{t('Connect a backup platform')}</h2>
      <p>{t('Add a VBR or Microsoft 365 backup source to view protected workloads and backup activity.')}</p>
      <Button asChild size="sm" variant="outline"><Link href="/settings/data-sources">{t('Data Sources')}</Link></Button>
    </section> : <>
      <PulseFilterBar configured={configured} filters={filters} days={days} mode={mode} onChange={update} hasIaas={hasIaas}/>
      <ProtectionActivity
      coverage={<WorkloadCoverage filters={filters} days={days} mode={mode} groups={groups} sources={inventorySources}
        loading={!groups.length && connected.some(source => source.inventory.loading)} hasIaas={hasIaas}
        group={query.get('workloadGroup')} onGroupChange={group => update({workloadGroup:group})}/>}
      missedPoints={<MissedRecoveryPoints filters={filters} days={days} mode={mode} directory={directory}/>}
      attention={<JobsNeedingAttention key={[days, ...eligible, ...filters.categories].join('/')} sources={selected} filters={filters}/>}
      history={history} filters={filters} days={days} mode={mode}
      activitySwitch={recoveryCloud && <div className={styles.activitySwitch} role="group" aria-label={t('Activity type')}>
        <button type="button" aria-pressed={!showRestoreSessions} onClick={() => update({activity:null})}>{t('Backup activity')}</button>
        <button type="button" aria-pressed={showRestoreSessions} onClick={() => update({activity:'m365-restores'})}>
          {t('Microsoft 365 restore sessions')}
          {restoreMetric.count !== undefined && <strong>{formatNumber(restoreMetric.count)}</strong>}
          {restoreMetric.partial && restoreMetric.count !== undefined && <small>{t('Partial')}</small>}
        </button>
      </div>}
      recoverySessions={showRestoreSessions && recoveryCloud && <Microsoft365RecoverySessions source={recoveryCloud} filters={filters} days={days}/>}
      />
      <RecoveryHorizonCard vbr={vbr} vbm={vbm} filters={filters} date={query.get('recoverBy')} onDate={date => update({recoverBy:date})}/>
      <RecoveryEvidenceCard vbr={vbr} cloud={recoveryCloud} filters={filters} days={days} revision={revision} manualRefresh={manualRefresh}/>
    </>}
  </main>
}
