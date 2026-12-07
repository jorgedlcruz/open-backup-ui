"use client"
// Open Backup UI v1.4.0
import { useRecoveryPresentation } from './use-presentation'
import { cloudProvider, protectedType, providerLabel, resourceLabel } from '@/lib/protected-data/cloud-types'
import { RestoreWorkflow } from './restore-workflow'
import { ApplicationExplorerLaunch } from './active-directory-launch'
import {ProtectedWorkloadActions} from './protected-workload-actions'
import { RecoveryHandoff } from './preparing-recovery'
import { multiVmKind, pointSelection, recoveryPickerHref, type PointSelection } from '@/lib/restore-points/recovery-selection'
import { isRestoreOperation, type RestoreOperation } from '@/lib/restore-points/workflow'
import { recoveryPreparingHref, activeDirectoryOperation, sqlOperation, observeRestoreLaunch, type RestoreLaunch } from '@/lib/restore-points/launch'
import workflow from './workflow.module.css'

import { FilterSelect } from '@/components/operations/filter-facet'
import { FilterFields } from '@/components/operations/filter-fields'
import { activeGridFilters } from '@/lib/operations/grid-filters'
import { FilterWorkspace } from '@/components/operations/filter-workspace'

import ops from '@/components/operations/operations.module.css'
import { Button } from '@/components/ui/button'
import { Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle } from '@/components/ui/dialog'
import { VBRRestorePointsCalendar } from '@/components/vbr-restore-points-calendar'
import { VBRRestorePointsTable } from '@/components/vbr-restore-points-table'
import { veeamApi } from '@/lib/api/veeam-client'
import { enrichPoints,fileAccounting,isFlagged,pointTime,recoveryReadiness,usableId,type RestorePointSnapshot } from '@/lib/restore-points/model'
import { cn } from '@/lib/utils'
import { ArrowLeft,ArrowUpRight,CalendarDays,CheckCircle2,CircleHelp,Clock3,Cloud,Database,FileStack,FolderOpen,FolderTree,HardDrive,HardDriveUpload,Layers3,List,Loader2,LockKeyhole,MonitorUp,MonitorPlay,RefreshCw,RotateCcw,Search,Server,ShieldCheck,TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect,useMemo,useState,useTransition,type ReactNode } from 'react'
import styles from './restore-points.module.css'

const recoveryIcons = {
  StartViVMInstantRecovery: MonitorPlay,
  StartHvVMInstantRecovery: MonitorUp,
  StartEntireVmRestore: RotateCcw,
  StartEntireVmRestoreHyperV: Server,
  StartEntireVmRestoreCloudDirector: Cloud,
  StartFCDInstantRecovery: HardDrive,
  StartFlrRestore: FolderOpen,
  StartDiskPublish: HardDriveUpload,
} satisfies Record<RestoreOperation, typeof HardDrive>

export function MalwareBadge({ value, fileFlagged = false }: { value?: string | null; fileFlagged?: boolean }) {
  const { t, label } = useRecoveryPresentation()
  const danger = isFlagged(value) || fileFlagged;
  return <span className={cn(ops.badge, danger ? ops.danger : value === 'Clean' ? ops.success : ops.neutral)}>
    <span className={ops.dot} />{fileFlagged && !isFlagged(value) ? t("File flagged") : value === 'Clean' ? t("Reported clean") : value ? label(value) : t("Unknown")}
  </span>;
}
function Panel({ title, subtitle, children, action }: { title: string; subtitle?: string; children: ReactNode; action?: ReactNode }) {
  return <section className={ops.panel}><div className={ops.panelHeading}><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>{children}</section>;
}
function Metric({ label, value, detail, icon }: { label: string; value: string; detail: string; icon: ReactNode }) {
  return <div className={ops.metric}><div className={ops.metricLabel}>{label}{icon}</div><div className={ops.metricValue}>{value}</div><p>{detail}</p></div>;
}

export function RestorePointExplorer({ objectId, backupId, pointId, name }: { objectId?: string; backupId?: string; pointId?: string; name?: string }) {
  const { t, formatNumber, date, age, size, label, diagnostic } = useRecoveryPresentation()

  const [snapshot, setSnapshot] = useState<RestorePointSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [malware, setMalware] = useState('all');
  const [repository, setRepository] = useState('all');
  const [view, setView] = useState<'list' | 'calendar'>('list');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [operation, setOperation] = useState<Exclude<RestoreLaunch['operation'],import('@/lib/restore-points/launch').AdditionalOperation> | null>(null);
  const router = useRouter()
  const [navigating, startTransition] = useTransition()
  const [handoff, setHandoff] = useState<RestoreLaunch>()
  const [chosenPoints, setChosenPoints] = useState<{source:string;ids:string[]}>({source:'',ids:[]})
  function openActivity(receipt: RestoreLaunch) {
    setHandoff(receipt)
    void observeRestoreLaunch(receipt.requestId).then(latest => {
      if (latest) setHandoff(current => current?.requestId === latest.requestId ? latest : current)
    })
    setSelectedId(null)
    setOperation(null)
    startTransition(() => router.push(recoveryPreparingHref(receipt)))
  }
  function inspectPoint(id: string) {
    setOperation(null);
    setSelectedId(id);
  }
  useEffect(() => {
    if (!objectId && !backupId) { setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true); setError(null);
    veeamApi.getRestorePointEvidence({ objectId, backupId, pointId, refresh: revision > 0 }, controller.signal).then(value => {
      if (!controller.signal.aborted) setSnapshot(value);
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Restore-point evidence could not be loaded.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [objectId, backupId, pointId, revision]);
  useEffect(() => { setSearch(''); setMalware('all'); setRepository('all'); setSelectedId(pointId ?? null); setOperation(null); }, [objectId, backupId, pointId]);
  const data = snapshot?.objectId === objectId && snapshot?.backupId === backupId ? snapshot : null;
  const rows = useMemo(() => data ? enrichPoints(data) : [], [data]);
  const accounting = useMemo(() => fileAccounting(rows), [rows]);
  const readiness = useMemo(() => data ? recoveryReadiness(data, rows, Date.parse(data.fetchedAt)) : null, [data, rows]);
  const selected = rows.find(row => row.point.id.toLowerCase() === selectedId?.toLowerCase());
  const scope = data ? [data.sourceKey, backupId, objectId].join('/') : ''
  const chosenIds = chosenPoints.source === scope ? chosenPoints.ids : []
  const chosen = rows.filter(row => chosenIds.includes(row.point.id))
  const selections = chosen.map(row => pointSelection(row)).filter((item):item is PointSelection => !!item)
  const pickable = !objectId && !!data?.sourceKey && rows.some(row => pointSelection(row))
  const selectedKind = operation && multiVmKind(operation)
  const externalPlatform=!!selected&&/Physical|UnstructuredData/i.test(selected.point.platformName||'')
  const externalObject=selected&&selected.point.verifiedObjectId!==null?(objectId||selected.point.verifiedObjectId||selected.point.applications?.[0]?.objectId||(selected.mapping==='confirmed'&&selected.file?.objectIds?.length===1?selected.file.objectIds[0]:undefined)):undefined
  const seed = selected && pointSelection(selected,objectId)
  const groupKinds = (['instant-vm','entire-vm'] as const).filter(kind =>
    chosen.every(row => row.point.allowedOperations?.some(op => multiVmKind(op) === kind)))
  function togglePoint(row: (typeof rows)[number]) {
    const next = pointSelection(row)
    if (!next) return
    const otherVMs = chosen.filter(previous => pointSelection(previous)?.objectId !== next.objectId)
    const ids = otherVMs.map(previous => previous.point.id)
    if (!chosenIds.includes(row.point.id)) {
      if (ids.length >= 32) return
      ids.push(row.point.id)
    }
    setChosenPoints({source:scope,ids})
  }
  const directory = selected?.point.applications?.find(app => app.kind === 'activeDirectory')
  const sql = selected?.point.applications?.find(app => app.kind === 'sql')
  const filtered = useMemo(() => rows.filter(row => {
    if (malware === 'flagged' && !row.flagged) return false;
    if (malware === 'clean' && (row.point.malwareStatus !== 'Clean' || row.flagged)) return false;
    if (malware === 'unknown' && row.point.malwareStatus) return false;
    if (repository !== 'all' && row.backup?.repositoryId !== repository) return false;
    return [row.point.id, row.point.name, row.backup?.name, row.backup?.repositoryName, row.file?.name, row.type, ...row.gfs].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  }), [rows, malware, repository, search]);
  const resetFilters = () => { setSearch(''); setMalware('all'); setRepository('all'); };
  const title = data?.subject?.name || name || (objectId ? t('Protected workload') : t('Backup recovery points'));
  const oldest = [...rows].reverse().find(row => pointTime(row.point) !== null && pointTime(row.point)! <= Date.parse(data?.fetchedAt || ''));
  const partialStorage = !data?.pointsComplete || accounting.unmatched > 0 || accounting.physical.unknown > 0;

  if (navigating && handoff) return <RecoveryHandoff receipt={handoff} />
  return <div className={cn(ops.console, styles.explorer)}>
    <Link href="/vbr/protected-data" className={styles.back}><ArrowLeft size={14} />{t("Protected data")}</Link>
    <header className={ops.header}>
      <div>
        <h1>{title}</h1><p>{t("Inspect recovery options, backup-file evidence, and the points you can recover from.")}</p>
        <div className={styles.identity}>{data?.subject?.platformName && <span>{label(providerLabel(data.subject.platformName))}{cloudProvider(data.subject.platformName) && data.subject.type && <> · {label(resourceLabel(protectedType(data.subject)))}</>}</span>}<span>{objectId ? t("Backup object") : t("Backup")} · {objectId || backupId || t("Not selected")}</span></div>
      </div>
      <div className={ops.headerActions}><span className={ops.source}><span className={cn(ops.dot, data && !error && ops.connected)} />{data?.sourceName || t("VBR source")}</span>
        <Button variant="outline" size="sm" disabled={loading || (!objectId && !backupId)} onClick={() => setRevision(n => n + 1)}><RefreshCw size={14} className={cn(loading && 'animate-spin')} />{t("Refresh")}</Button>
      </div>
    </header>
    {error && <div className={ops.notice} role="alert"><TriangleAlert size={20} /><div><strong>{data ? t("Refresh failed. Showing the previous snapshot.") : t("Unable to load recovery points.")}</strong><p>{diagnostic(error)}</p></div><Link href="/connect">{t("Connections")}<ArrowUpRight size={14} /></Link></div>}
    {!data ? <div className={ops.loading}>{loading ? <><Loader2 size={28} className="animate-spin" /><h2>{t("Loading recovery evidence")}</h2><p>{t("Reading restore points, unique backup files, and destination states.")}</p></> : <><Database size={28} /><h2>{!objectId && !backupId ? t("Select a protected workload") : t("Recovery evidence is unavailable")}</h2><p>{!objectId && !backupId ? t("Open a workload from Protected Data to inspect its recovery points.") : t("Check the connection and retry. Missing evidence is not an empty backup.")}</p><Button asChild variant="outline"><Link href="/vbr/protected-data">{t("Open protected data")}</Link></Button></>}</div> : <>
      {pointId && !loading && !error && !rows.some(row => row.point.id.toLowerCase() === pointId.toLowerCase()) &&
        <p className={ops.notice} role="status">{t('The selected restore point could not be verified for this workload.')}</p>}
      {!!data.warnings.length && <details className={ops.warnings}><summary>{t('Evidence gaps · {count} collection notices', { count: formatNumber(data.warnings.length) })}</summary><ul>{data.warnings.map(warning => <li key={warning}>{diagnostic(warning)}</li>)}</ul></details>}
      <div className={ops.metrics}>
        <Metric label={t("Latest point age")} value={age(readiness!.ageHours)} detail={readiness!.latest ? t('{date} · at refresh', { date: date(readiness!.latest.point.creationTime) }) : t("No valid restore-point date reported")} icon={<Clock3 size={18} />} />
        <Metric label={t("Recovery points")} value={formatNumber(rows.length)} detail={t('{collection} · oldest {date}', { collection: data.pointsComplete ? t('Loaded collection') : t('Partial collection'), date: oldest ? date(oldest.point.creationTime) : t('Unknown') })} icon={<Layers3 size={18} />} />
        <Metric label={t("Repository locations")} value={rows.length && !readiness!.locations.length ? t('Unknown') : formatNumber(readiness!.locations.length)} detail={t('{count} points without a destination · independence unverified', { count: formatNumber(readiness!.unmappedLocations) })} icon={<HardDrive size={18} />} />
        <Metric label={t("Unique-file storage")} value={size(accounting.physical.bytes)} detail={partialStorage ? t('{count} measured files · partial subtotal · whole-file sizes', { count: formatNumber(accounting.physical.measured) }) : t('{count} measured files · whole-file sizes', { count: formatNumber(accounting.physical.measured) })} icon={<FileStack size={18} />} />
      </div>
      <section className={cn(styles.readiness, readiness!.flagged > 0 && styles.flagged)} aria-label={t("Recovery readiness")}>
        <div className={styles.readinessTitle}><ShieldCheck size={23} /><div><h2>{t("Recovery readiness")}</h2><p>{readiness!.flagged ? t('{count} points need security review before recovery.', { count: formatNumber(readiness!.flagged) }) : rows.length ? t("Recovery evidence is available. Verification gaps remain.") : data.pointsComplete ? t("No recovery points were returned for this selection.") : t("No points loaded. Collection coverage is incomplete.")}</p></div>{readiness!.flagged > 0 && <Button variant="outline" size="sm" onClick={() => { setMalware('flagged'); setRepository('all'); setSearch(''); }}>{t("Show flagged points")}</Button>}</div>
        <div className={styles.readinessGrid}>
          <div><Clock3 size={16} /><strong>{t("Backup freshness")}</strong><span>{age(readiness!.ageHours)}</span><small>{t("No RPO target configured")}</small></div>
          <div><ShieldCheck size={16} /><strong>{t("Malware evidence")}</strong><span>{t('{flagged} flagged · {clean} reported clean', { flagged: formatNumber(readiness!.flagged), clean: formatNumber(readiness!.reportedClean) })}</span><small>{t("Clean labels do not prove a recent scan")}</small></div>
          <div><Layers3 size={16} /><strong>{t("Recovery options")}</strong><span>{t('{count} points with reported operations', { count: formatNumber(readiness!.supported) })}</span><small>{t("Inspect a point for its supported paths")}</small></div>
          <div><LockKeyhole size={16} /><strong>{t("Immutability & testing")}</strong><span>{t("Unknown")}</span><small>{t("Point-level expiry and recovery-test evidence unavailable")}</small></div>
        </div>
      </section>
      <div className={styles.layout}>
        <div className={styles.mainColumn}>
          <section className={ops.panel} aria-label={t("Restore points")}>
            <div className={ops.panelHeading}><div><h2>{t("Recovery point explorer")}</h2><p>{t('{visible} of {count} loaded points · newest first · local time', { visible: formatNumber(filtered.length), count: formatNumber(rows.length) })}</p></div>
              <div className={styles.viewToggle}><button aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={14} />{t("List")}</button><button aria-pressed={view === 'calendar'} onClick={() => setView('calendar')}><CalendarDays size={14} />{t("Calendar")}</button></div>
            </div>
            <FilterWorkspace label={t("Grid filters")} activeCount={activeGridFilters({query:search,malware,repository})} search={<><label className={ops.search}><Search size={15} /><input aria-label={t("Search recovery points")} placeholder={t("Job, repository, file, point ID…")} value={search} onChange={event => setSearch(event.target.value)} /></label></>} onClear={resetFilters} filters={<FilterFields><FilterSelect label={t("Malware filter")} value={malware} onValueChange={event => setMalware(event)}><option value="all">{t("All malware states")}</option><option value="flagged">{t("Flagged points")}</option><option value="clean">{t("Reported clean")}</option><option value="unknown">{t("Unknown status")}</option></FilterSelect>
<FilterSelect label={t("Repository filter")} value={repository} onValueChange={event => setRepository(event)}><option value="all">{t("All repositories")}</option>{readiness!.locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}</FilterSelect></FilterFields>}>
            {chosen.length > 0 && data.sourceKey && <div className={styles.groupActions} role="group" aria-label={t('Recover selected VMs')}>
              <strong>{t('{count} VMs selected',{count:formatNumber(chosen.length)})}</strong>
              {groupKinds.map(kind => <Button asChild key={kind} size="sm" variant="outline"><Link href={recoveryPickerHref(kind,data.sourceKey!,selections)}>
                {kind === 'instant-vm' ? t('Instant VM Recovery') : t('Entire VM restore')}<ArrowUpRight size={14}/></Link></Button>)}
              {!groupKinds.length && <span>{t('Choose points that support the same recovery type.')}</span>}
              <Button size="sm" variant="ghost" onClick={() => setChosenPoints({source:scope,ids:[]})}>{t('Clear selection')}</Button>
            </div>}
{!filtered.length ? <div className={ops.empty}><CircleHelp size={25} /><p>{rows.length ? t("No points match these filters.") : data.pointsComplete ? t("No restore points reported for this selection.") : t("The partial collection contains no restore points.")}</p>{rows.length > 0 && <Button size="sm" variant="outline" onClick={resetFilters}>{t("Clear filters")}</Button>}</div>
              : view === 'list' ? <VBRRestorePointsTable data={filtered} onInspect={inspectPoint} showWorkload={!objectId}
                  picker={pickable ? {checked: row => chosenIds.includes(row.point.id),
                    available: row => !!pointSelection(row) && (chosen.length < 32 || selections.some(item => item.objectId === pointSelection(row)?.objectId)),
                    toggle:togglePoint} : undefined}/> : <VBRRestorePointsCalendar data={filtered} onInspect={inspectPoint} showWorkload={!objectId} />}
<div className={ops.panelFoot}>{t("File sizes describe the entire matched file. Shared files can contain other points or workloads; they are counted once in the storage summary.")}</div>
</FilterWorkspace></section>
        </div>
        <aside className={styles.sideColumn}>
          <Panel title={t("Recovery locations")} subtitle={t("Observed repository IDs, not independent copies")}>
            <div className={styles.locations}>{readiness!.locations.length ? readiness!.locations.map(location => <div key={location.id}>
              <strong><Link className="hover:underline" href={`/vbr/infrastructure/repositories/${encodeURIComponent(location.id)}`}>{location.name}</Link></strong><span className={cn(ops.badge, location.online === false ? ops.danger : location.online === true ? ops.success : ops.neutral)}>{location.online === false ? t("Offline") : location.online === true ? t("Online") : t("State unknown")}</span>
              <p>{t('{count} points · latest {date}', { count: formatNumber(location.points), date: date(location.latest) })}</p>
            </div>) : <p className={styles.muted}>{t("No repository mapping available.")}</p>}</div>
          </Panel>
          <Panel title={t("Storage accounting")} subtitle={t("Whole files referenced by the loaded points")}>
            <dl className={styles.accounting}><div><dt>{t("Unique matched files")}</dt><dd>{formatNumber(accounting.files)}</dd></div><div><dt>{t("Known shared files")}</dt><dd>{formatNumber(accounting.shared)}</dd></div><div><dt>{t("Unmapped points")}</dt><dd>{formatNumber(accounting.unmatched)}</dd></div><div><dt>{partialStorage ? t('Stored bytes (subtotal)') : t('Stored bytes')}</dt><dd>{size(accounting.physical.bytes)}</dd></div><div><dt>{!data.pointsComplete || accounting.unmatched || accounting.logical.unknown ? t('Before compression / dedupe (subtotal)') : t('Before compression / dedupe')}</dt><dd>{size(accounting.logical.bytes)}</dd></div><div><dt>{t("Unknown file sizes")}</dt><dd>{formatNumber(accounting.physical.unknown)}</dd></div><div><dt>{t("Measured reduction")}</dt><dd>{accounting.reduction === null ? t("Unknown") : formatNumber(accounting.reduction / 100, { style: 'percent', maximumFractionDigits: 1 })}</dd></div></dl>
            <div className={ops.panelFoot}>{t("These are file-level observations, not exclusive workload usage or the space freed by deleting a point. Dependent chain files may be additional.")}</div>
          </Panel>
          <Panel title={t("Evidence boundaries")}><div className={styles.boundaries}><p><CircleHelp size={15} />{t("A restore point and an allowed operation do not prove successful recovery.")}</p><p><LockKeyhole size={15} />{t("Repository configuration alone does not establish this point’s immutable-until date.")}</p><p><CheckCircle2 size={15} />{t("Use a verified recovery test and an explicit recovery target to establish readiness.")}</p></div></Panel>
        </aside>
      </div>
      <footer className={ops.footer}><span><Database size={12} />{t('VBR · {source} · snapshot {date}', { source: data.sourceName, date: date(data.fetchedAt) })}</span></footer>
    </>}
    <Dialog open={!!selected} onOpenChange={open => { if (!open) setSelectedId(null); }}><DialogContent className={styles.dialog}>
      {selected && <><DialogHeader><DialogTitle>{operation ? label(operation) : t("Restore point")}</DialogTitle><DialogDescription>{selected.point.name || title} · {date(selected.point.creationTime)}</DialogDescription></DialogHeader>
        <div className={styles.detailBadges}><span className={ops.badge}>{label(selected.type)}</span><MalwareBadge value={selected.point.malwareStatus} fileFlagged={isFlagged(selected.file?.severity)} />{selected.gfs.map(flag => <span className={ops.badge} key={flag}>{label(flag)}</span>)}</div>
        {selected.flagged && <div className={styles.securityNotice}><TriangleAlert size={18} />{t("Review the reported threat and scan evidence before choosing this point.")}</div>}
        {operation === activeDirectoryOperation || operation === sqlOperation ? ((operation===sqlOperation?sql:directory) && data?.sourceKey ?
          <ApplicationExplorerLaunch key={selected.point.id+operation} sql={operation===sqlOperation} point={selected.point} backupObjectId={(operation===sqlOperation?sql:directory)!.objectId} sourceKey={data.sourceKey} onBack={() => setOperation(null)} onLaunch={openActivity}/> :
          <p role="status">{t('Application browsing is unavailable for this restore point.')}</p>) :
        operation ? <>
          {selectedKind && data?.sourceKey && <Link className={styles.expandRecovery} href={recoveryPickerHref(selectedKind,data.sourceKey,seed ? [seed] : [])}>
            <Layers3 size={15} aria-hidden/>{seed ? t('Add VMs to this recovery') : t('Select VMs in Recovery Center')}<ArrowUpRight size={14} aria-hidden/></Link>}
          <RestoreWorkflow key={selected.point.id + operation} point={selected.point} flagged={selected.flagged} sourceKey={data?.sourceKey} operation={operation} onBack={() => setOperation(null)} onLaunch={openActivity} /></> : <>
        <dl className={cn(styles.detailGrid, workflow.primaryEvidence)} aria-label={t('Recovery point evidence')}>
          <div><dt>{t("Job / backup")}</dt><dd>{usableId(selected.backup?.jobId) ? <Link href={`/vbr/jobs/${encodeURIComponent(selected.backup.jobId)}`}>{selected.backup.name || selected.backup.jobId}</Link> : selected.backup?.name || t("Unknown")}</dd></div>
          <div><dt>{t("Repository")}</dt><dd>{usableId(selected.backup?.repositoryId) ? <Link href={`/vbr/infrastructure/repositories/${encodeURIComponent(selected.backup.repositoryId)}`}>{selected.backup.repositoryName || selected.backup.repositoryId}</Link> : t("Unknown")}</dd></div>
          <div className={workflow.fullWidth}><dt>{t("File path")}</dt><dd>{selected.file?.name || t("Unknown")}</dd></div>
          <div><dt>{t("Original workload size")}</dt><dd>{size(selected.point.originalSize)}</dd></div>
          <div><dt>{t("Whole-file stored size")}</dt><dd>{size(selected.file?.backupSize)}</dd></div>
        </dl>
        <section className={styles.detailSection}><h3>{t("Available recovery operations")}</h3>
          {externalPlatform ? (data?.sourceKey&&externalObject?<ProtectedWorkloadActions key={selected.point.id} sourceKey={data.sourceKey} point={selected.point} objectId={externalObject}/>:<span>{t('Select a protected workload.')}</span>) : selected.point.allowedOperations == null ? <span className={styles.muted}>{t("Unknown — operations were not reported.")}</span> : selected.point.allowedOperations.length ? <ul className={workflow.operations}>{[...new Set(selected.point.allowedOperations)].map(item => {
            if (!isRestoreOperation(item)) return <li key={item}><span>{label(item)} · {t('Available in VBR')}</span></li>
            const Icon = recoveryIcons[item]
            return <li key={item}><button type="button" onClick={() => setOperation(item)}><Icon size={16} aria-hidden="true" />{label(item)}</button></li>
          })}</ul> : <span className={styles.muted}>{t("VBR reported no available operations.")}</span>}
        </section>
        {!externalPlatform && (directory || sql) && data?.sourceKey && <section className={styles.detailSection}><h3>{t('Application items')}</h3>
          <ul className={workflow.operations}>{directory && <li><button type="button" onClick={() => setOperation(activeDirectoryOperation)}>
            <FolderTree size={16} aria-hidden/>{t('Microsoft Active Directory')}</button></li>}
            {sql && <li><button type="button" onClick={()=>setOperation(sqlOperation)}><Database size={16} aria-hidden/>{t('Microsoft SQL Server')}</button></li>}</ul>
        </section>}
        <section className={styles.detailSection}><h3>{t("Recovery point evidence")}</h3><dl className={styles.detailGrid}>
          <div><dt>{t("Type evidence")}</dt><dd>{label(selected.typeSource)}</dd></div><div><dt>{t("GFS flags")}</dt><dd>{selected.gfs.length ? selected.gfs.map(label).join(', ') : selected.gfsSource === 'Not reported' ? t("Unknown") : t("None reported")}<small>{label(selected.gfsSource)}</small></dd></div>
          <div><dt>{t("Point malware status")}</dt><dd>{selected.point.malwareStatus ? label(selected.point.malwareStatus) : t("Unknown")}<small>{t("Scan time and provenance not reported")}</small></dd></div><div><dt>{t("File malware status")}</dt><dd>{selected.file?.severity ? label(selected.file.severity) : t("Unknown")}</dd></div>
          <div><dt>{t("Whole-file data size")}</dt><dd>{size(selected.file?.dataSize)}</dd></div><div><dt>{t("Workloads sharing this file")}</dt><dd>{selected.file?.objectIds ? formatNumber(selected.file.objectIds.length) : t("Unknown")}</dd></div>
          <div><dt>{t("File mapping")}</dt><dd>{selected.mapping === 'confirmed' ? usableId(selected.point.backupFileId) ? t("Direct backup-file ID") : t("File restore-point membership") : selected.mapping === 'ambiguous' ? t("Conflicting / ambiguous evidence") : t("Unknown")}</dd></div><div><dt>{t("Recovery test / immutable-until")}</dt><dd>{t("Unknown")}</dd></div>
        </dl></section>
        <section className={styles.detailSection}><h3>{t("Source identifiers")}</h3><dl className={styles.identifiers}><dt>{t("Restore point")}</dt><dd>{selected.point.id}</dd><dt>{t("Backup")}</dt><dd>{selected.point.backupId}</dd><dt>{t("Backup file")}</dt><dd>{selected.file?.id || selected.point.backupFileId || t("Unknown")}</dd><dt>{t("Session")}</dt><dd>{usableId(selected.point.sessionId) ? <Link href={`/vbr/sessions/${selected.point.sessionId}`}>{t("Investigate session ↗")}</Link> : t("Unknown")}</dd></dl></section>
        </>}
      </>}
    </DialogContent></Dialog>
  </div>;
}
