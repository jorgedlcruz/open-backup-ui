"use client"
// Open Backup UI v1.6.0

import { Trans,useI18n } from '@/components/providers/i18n-provider'
import { FilterSelect } from '@/components/operations/filter-facet'
import { FilterCondition,FilterFields,GridViewMenu } from '@/components/operations/filter-fields'
import { FilterWorkspace } from '@/components/operations/filter-workspace'

import { SortableGrid } from '@/components/ui/sortable-grid'
import { useCallback,useEffect,useMemo,useState } from 'react'
import { observeJobSourceChanges } from '@/lib/job-builder/source-change'
import { applicationRequest } from '@/lib/api/application-request'
import { proxiesHref,workerEndpoint,workerHref } from './proxmox-worker-test'
import { mergeProxyWorkers,type ProxyWorker } from '@/lib/proxies/model'

import { Empty,Loading,Notice,Pager,Panel,SearchBox,date,useEvidence,useRefresh } from '@/components/investigation/shared'
import ops from '@/components/operations/operations.module.css'
import { Button } from '@/components/ui/button'
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator,DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { veeamApi } from '@/lib/api/veeam-client'
import { buildProxies,defaultProxyFilters,matchesProxy,networkFallback,onlineEnabled,proxyHref,proxyIssues,proxyPage,proxyType,taskLimit,transport,transportNames,type ProxyFilters,type ProxyIssue,type ProxyRow } from '@/lib/proxies/model'
import { cn } from '@/lib/utils'
import { ArrowLeft,ArrowUpRight,CircleHelp,FlaskConical,MoreHorizontal,Network,Plus,Power,PowerOff,RefreshCw,ServerCog,Trash2,TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import { toast } from 'sonner'
import styles from './proxy-operations.module.css'

type Tone = 'neutral' | 'danger' | 'warning' | 'success' | 'active'
function Badge({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const { t } = useI18n()
  return <span className={cn(ops.badge, ops[tone])}><span className={ops.dot} />{t(label)}</span>
}
const flag = (value?: boolean | null) => value === true ? 'Enabled' : value === false ? 'Disabled' : 'Not reported'
function Health({ row }: { row: ProxyRow }) {
  const { t } = useI18n()
  return <div className={styles.badges}>
    {row.worker && <Badge label={t('Worker') + ' · ' + t(row.worker.status || 'Not reported')} />}
    {(row.config || row.state) && <>
    <Badge label={row.state?.isOnline === true ? t("Online") : row.state?.isOnline === false ? t("Offline") : t("Availability unknown")} tone={row.state?.isOnline === true ? 'success' : row.state?.isOnline === false ? 'danger' : 'neutral'} />
    <Badge label={row.state?.isDisabled === true ? t("Disabled") : row.state?.isDisabled === false ? t("Enabled") : t("Enabled state unknown")} tone={row.state?.isDisabled === true ? 'warning' : 'neutral'} />
    </>}
  </div>
}
function Updates({ row }: { row: ProxyRow }) {
  const { t } = useI18n()
  return <Badge label={row.state?.isOutOfDate === true ? t("Update required") : row.state?.isOutOfDate === false ? t("Up to date") : t("Not reported")} tone={row.state?.isOutOfDate === true ? 'warning' : row.state?.isOutOfDate === false ? 'success' : 'neutral'} />
}
function Tasks({ row }: { row: ProxyRow }) {
  const { t, formatNumber } = useI18n()
  const limit = taskLimit(row)
  return <div className={styles.tasks}><strong className={limit === 0 ? ops.warning : undefined}>{limit === null ? t('Not reported') : formatNumber(limit)}</strong><small>{limit === null ? t('Task limit unavailable') : t('Configured task limit')}</small></div>
}
type ProxyAction = { row: ProxyRow; type: 'enable' | 'disable' | 'remove' }
function Actions({ row, sourceKey, onAction }: { row: ProxyRow; sourceKey?: string; onAction: (action: ProxyAction) => void }) {
  const { t } = useI18n()
  const testHref = row.worker && sourceKey ? workerHref(sourceKey, row.worker.id) : undefined
  if (!row.config && !testHref) return null
  return <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label={t('Actions for {name}', {name:row.name})}><MoreHorizontal size={17} /></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
    {testHref && <DropdownMenuItem asChild><Link href={testHref}><FlaskConical size={14} /><Trans>Test worker</Trans></Link></DropdownMenuItem>}
    {testHref && row.config && <DropdownMenuSeparator />}
    {row.config && <>
    {row.state?.isDisabled === true && <DropdownMenuItem onSelect={() => onAction({ row, type: 'enable' })}><Power size={14} />{t('Enable proxy')}</DropdownMenuItem>}
    {row.state?.isDisabled === false && <DropdownMenuItem onSelect={() => onAction({ row, type: 'disable' })}><PowerOff size={14} />{t('Disable proxy')}</DropdownMenuItem>}
    {row.state?.isDisabled == null && <DropdownMenuItem disabled>{t('Enabled state not reported')}</DropdownMenuItem>}
    <DropdownMenuSeparator /><DropdownMenuItem className="text-destructive" onSelect={() => onAction({ row, type: 'remove' })}><Trash2 size={14} />{t('Remove proxy')}</DropdownMenuItem>
    </>}
  </DropdownMenuContent></DropdownMenu>
}
const issueFilters: { value: ProxyIssue; label: string }[] = [
  { value: 'all', label: 'All proxies' }, { value: 'attention', label: 'Needs attention' },
  { value: 'offline', label: 'Offline' }, { value: 'disabled', label: 'Disabled' },
  { value: 'outdated', label: 'Component updates' }, { value: 'zeroTasks', label: 'Zero task limit' },
  { value: 'noFallback', label: 'No NBD fallback' }, { value: 'unknown', label: 'Missing evidence' },
]
function ProxyDetail({ row }: { row: ProxyRow }) {
  const { t } = useI18n()
  const settings = row.config?.server, datastores = settings?.connectedDatastores
  const issues = proxyIssues(row)
  const findings = [
    issues.offline && t("VBR reports this proxy offline. Check its managed host and connectivity."),
    issues.disabled && t("This proxy is disabled in VBR and is unavailable for new task assignments."),
    issues.outdated && t("Proxy components require an update."),
    issues.zeroTasks && t("VBR reports a concurrent task limit of zero. Review the configured limit in VBR."),
    issues.noFallback && t("Network fallback is explicitly disabled for this transport mode. Review whether this matches your intended configuration."),
    issues.unknown && t("Some proxy evidence is missing or conflicting. Review the unknown fields below before making changes."),
  ].filter(Boolean) as string[]
  return <>
    {!!findings.length && <div className={styles.findings}><TriangleAlert size={18} /><ul>{findings.map(f => <li key={f}>{f}</li>)}</ul></div>}
    <div className={styles.detailGrid}>
      <Panel title="Availability & host" subtitle="Proxy state and managed-host evidence retain their separate meanings.">
        <dl className={styles.facts}>
          <div><dt>{t("Proxy availability / state")}</dt><dd><Health row={row} /></dd></div>
          <div><dt>{t("Proxy components")}</dt><dd><Updates row={row} /></dd></div>
          <div><dt>{t("Proxy type")}</dt><dd>{t(proxyType(row.type))}</dd></div>
          <div><dt>{t("Managed host")}</dt><dd>{row.hostId ? <Link className={ops.textLink} href={`/vbr/infrastructure/managed-servers/${encodeURIComponent(row.hostId)}`}>{row.hostName}<ArrowUpRight size={13} /></Link> : row.hostName}</dd></div>
          <div><dt>{t("Host type")}</dt><dd>{row.host?.type || t("Not reported")}{row.host?.isVBRLinuxAppliance === true && " · " + t("VBR Linux appliance")}</dd></div>
          <div><dt>{t("Managed-host status")}</dt><dd>{t(row.host?.status || 'Not reported')}</dd></div>
          <div><dt>{t("Host updates")}</dt><dd>{t(row.host?.updatesState || 'Not reported')}</dd></div>
          <div><dt><Trans>{"Description"}</Trans></dt><dd>{row.config?.description || row.state?.description || t("Not reported")}</dd></div>
        </dl>
      </Panel>
      <Panel title="Transport & concurrency" subtitle="Configured policy; the transport selected for an individual task may differ.">
        <dl className={styles.facts}>
          <div><dt>{t("Transport mode")}</dt><dd>{t(transport(row).label)}</dd></div>
          <div><dt>{t("Network fallback")}</dt><dd>{t(networkFallback(row))}{row.type === 'ViProxy' && settings?.transportMode === 'Auto' && <small>{t("Explicit fallback flag; automatic transport selection is separate.")}</small>}</dd></div>
          <div><dt>{t("Network transport encryption")}</dt><dd>{row.type === 'ViProxy' ? t(flag(settings?.hostToProxyEncryption)) : t("Not applicable")}{row.type === 'ViProxy' && <small>{t("Host-to-proxy TLS setting when network transport is used.")}</small>}</dd></div>
          <div><dt>{t("Concurrent task limit")}</dt><dd><Tasks row={row} /></dd></div>
          <div><dt>{t("Active tasks / utilization")}</dt><dd>{t("Not exposed by proxy inventory")}<small>{t("A configured limit does not measure current load or available slots.")}</small></dd></div>
        </dl>
        <p className={ops.panelFoot}>{t("VMware transport modes and network settings do not apply to general-purpose or Hyper-V off-host proxies. Zero and missing task limits are never treated as unlimited.")}</p>
      </Panel>
    </div>
    {row.type === 'ViProxy' && <Panel title="Connected datastores" subtitle="Configured direct SAN/NFS datastore access. This does not measure current connectivity.">
      <dl className={styles.facts}><div><dt>{t("Automatic datastore detection")}</dt><dd>{t(flag(datastores?.autoSelectEnabled))}</dd></div></dl>
      {datastores?.datastores?.length ? <div className={ops.tableScroll}><SortableGrid rows={datastores.datastores} columns={[{id:'datastore',value:r=>r.datastore?.name || r.datastore?.objectId},{id:'host',value:r=>r.datastore?.hostName},{id:'count',value:r=>r.vmCount}]}>{(sortedDatastores)=>(<table className={ops.table}><thead><tr><th>{t("Datastore")}</th><th>{t("Inventory host")}</th><th>{t("Reported VM count")}</th></tr></thead><tbody>{sortedDatastores.map((d, index) => <tr key={index}><td>{d.datastore?.name || d.datastore?.objectId || t("Not reported")}</td><td>{d.datastore?.hostName || t("Not reported")}</td><td>{d.vmCount != null && Number.isSafeInteger(d.vmCount) && d.vmCount >= 0 ? d.vmCount : t("Not reported")}</td></tr>)}</tbody></table>)}</SortableGrid></div> : <Empty>{datastores?.autoSelectEnabled === true ? t("Datastores are detected automatically; no explicit datastore entries were returned.") : datastores?.datastores ? t("No explicit datastore entries were returned.") : t("Datastore configuration was not reported.")}</Empty>}
    </Panel>}
    <Panel title="Source identifiers"><dl className={styles.facts}><div><dt>{t("Proxy ID")}</dt><dd><code>{row.id}</code></dd></div><div><dt>{t("Host ID")}</dt><dd><code>{row.hostId || t("Not reported")}</code></dd></div>{row.hostConflict && <><div><dt>{t("Configured host ID")}</dt><dd><code>{row.config?.server?.hostId}</code></dd></div><div><dt>{t("State host ID")}</dt><dd><code>{row.state?.hostId}</code></dd></div></>}</dl></Panel>
  </>
}
export function ProxyOperations({ id }: { id?: string }) {
  const [sourceEpoch,setSourceEpoch]=useState(0)
  useEffect(()=>observeJobSourceChanges(()=>setSourceEpoch(value=>value+1)),[])
  return <ProxyView key={sourceEpoch} id={id} />
}
type WorkerInventory = { sourceKey: string; sourceName: string; workers: ProxyWorker[] }
const loadWorkerInventory = (signal: AbortSignal) => applicationRequest<WorkerInventory>(workerEndpoint + '?list=1', { signal })

function ProxyView({ id }: { id?: string }) {
  const { t, formatNumber } = useI18n()
  const { revision, refresh } = useRefresh()
  const load = useCallback((signal: AbortSignal) => veeamApi.getProxyInventory(signal), [])
  const { data, error, loading } = useEvidence(load, revision)
  const workerRead = useEvidence(loadWorkerInventory, revision)
  const sameSource = !data || !workerRead.data || workerRead.data.sourceKey === data.sourceKey
  const workers = sameSource && !workerRead.error ? workerRead.data : null
  const rows = useMemo(() => mergeProxyWorkers(data ? buildProxies(data) : [], workers?.workers ?? []), [data, workers])
  const [filters, setFilters] = useState<ProxyFilters>(defaultProxyFilters), [order, setOrder] = useState('risk'), [page, setPage] = useState(0)
  const [action, setAction] = useState<ProxyAction | null>(null), [pending, setPending] = useState(false)
  const view = useMemo(() => proxyPage(rows, filters, order, page), [rows, filters, order, page])
  const selected = id ? rows.find(r => r.id === id) : null
  const counts = Object.fromEntries(issueFilters.map(f => [f.value, rows.filter(row => matchesProxy(row, { ...defaultProxyFilters, issue: f.value })).length]))
  const full = data?.configs.complete && data.states.complete && data.hosts.complete && !error && !!workers
  const sourceName = data?.sourceName ?? workers?.sourceName
  const waitingForInventory = !data && (!workers || loading)
  const warnings = [...(data?.warnings ?? [])]
  if (workerRead.error) warnings.push(workerRead.error)
  if (!sameSource) warnings.push(t('The connected VBR source changed. Refresh the inventory.'))
  const filtered = Object.keys(filters).some(k => filters[k as keyof ProxyFilters] !== defaultProxyFilters[k as keyof ProxyFilters])
  function change<K extends keyof ProxyFilters>(key: K, value: ProxyFilters[K]) { setFilters(current => ({ ...current, [key]: value })); setPage(0) }
  function quick(issue: ProxyIssue) { setFilters({ ...defaultProxyFilters, issue }); setPage(0) }
  async function runAction() {
    if (!action || pending) return
    setPending(true)
    try {
      if (action.type === 'enable') await veeamApi.enableBackupProxy(action.row.id)
      else if (action.type === 'disable') await veeamApi.disableBackupProxy(action.row.id)
      else await veeamApi.deleteBackupProxy(action.row.id)
      toast.success(t('Proxy request accepted'))
      setAction(null); refresh()
    } catch (error) { toast.error(error instanceof Error ? error.message : t('Proxy action failed')) }
    finally { setPending(false) }
  }
  return <div className={cn(ops.console, styles.page)}>
    <header className={ops.header}><div><h1>{id ? selected?.name || t('Proxy investigation') : <Trans>{'Proxies & workers'}</Trans>}</h1><p>{id ? t('Availability, transport policy, and task limits for this proxy.') : <Trans>Review backup proxies and deploy or test Proxmox VE workers.</Trans>}</p></div><div className={ops.headerActions}>{id && <Link className={ops.backLink} href="/vbr/infrastructure/proxies"><ArrowLeft size={14} /><Trans>{'Proxies & workers'}</Trans></Link>}{sourceName && <span className={ops.source}><span className={ops.dot} />{sourceName}</span>}<Button variant="outline" size="sm" disabled={loading} onClick={refresh}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /><Trans>{"Refresh"}</Trans></Button>{selected && <Actions row={selected} sourceKey={workers?.sourceKey} onAction={setAction} />}</div></header>
    {error && <Notice error>{error}{data && ' ' + t('Showing the previous snapshot; this refresh failed.')}</Notice>}
    {waitingForInventory ? loading || workerRead.loading ? <Loading>{t('Loading inventory…')}</Loading> : <Empty>{t('Inventory is unavailable.')}</Empty> : <>
      {!!warnings.length && <details className={ops.warnings}><summary>{t('Data coverage notes')} · {formatNumber(warnings.length)}</summary><ul>{warnings.map(w => <li key={w}>{t(w)}</li>)}</ul></details>}
      {id ? selected ? <ProxyDetail row={selected} /> : <Empty>{data?.configs.complete && data.states.complete ? t('Proxy not found.') : t('Proxy not found. The inventory is incomplete.')}<Link className={ops.backLink} href="/vbr/infrastructure/proxies">{t('Proxy & worker inventory')}</Link></Empty> : <>
        <div className={ops.metrics}>
          <button className={cn(ops.metric, styles.metric)} onClick={() => quick('all')}><div className={ops.metricLabel}><Trans>{'Proxies & workers'}</Trans><ServerCog size={17} /></div><div className={ops.metricValue}>{formatNumber(rows.length)}</div><p>{t('Hosts')} · {formatNumber(new Set(rows.map(r => r.hostId).filter(Boolean)).size)} · {full ? t('Complete inventory') : t('Partial evidence')}</p></button>
          <button className={cn(ops.metric, styles.metric)} onClick={() => quick('onlineEnabled')}><div className={ops.metricLabel}>{t('Online & enabled')}<Network size={17} /></div><div className={cn(ops.metricValue, ops.success)}>{data?.states.available ? formatNumber(rows.filter(onlineEnabled).length) : t('Unknown')}</div><p>{t('Task load unavailable')}</p></button>
          <button className={cn(ops.metric, styles.metric)} onClick={() => quick('attention')}><div className={ops.metricLabel}>{t('Needs attention')}<TriangleAlert size={17} /></div><div className={cn(ops.metricValue, counts.attention ? ops.danger : ops.neutral)}>{counts.attention > 0 || data?.states.available ? formatNumber(counts.attention) : t('Unknown')}</div><p>{data?.states.available ? t('{offline} offline · {disabled} disabled · {outdated} outdated', {offline:formatNumber(counts.offline), disabled:formatNumber(counts.disabled), outdated:formatNumber(counts.outdated)}) : t('Proxy states unavailable · configured limits only')}</p></button>
          <button className={cn(ops.metric, styles.metric)} onClick={() => quick('unknown')}><div className={ops.metricLabel}>{t('Missing evidence')}<CircleHelp size={17} /></div><div className={ops.metricValue}>{formatNumber(counts.unknown)}</div><p>{t('Unknown state, transport, limits, or configuration')}</p></button>
        </div>
        <Panel title="Proxy & worker inventory" action={<span className={ops.smallTag}>{t('Matching records')} · {formatNumber(view.count)}</span>}>
          <FilterWorkspace label="Proxy & worker inventory filters" search={<><SearchBox label="Search proxies, workers, hosts, or IDs" value={filters.query} onChange={value => change('query', value)} /></>} onClear={() => { setFilters(defaultProxyFilters); setPage(0) }} filters={<FilterFields><FilterCondition>{issueFilters.map(f => <button key={f.value} aria-pressed={filters.issue === f.value} onClick={() => change('issue', f.value)} className={cn(styles.quickFilter, filters.issue === f.value && styles.selected)}>{t(f.label)}<span>{formatNumber(counts[f.value])}</span></button>)}</FilterCondition>
<FilterSelect label={"Proxy type"} value={filters.type} onValueChange={e => change('type', e)}><option value="all">{t('All types')}</option>{[...new Set(rows.map(r => r.type))].sort().map(type => <option key={type} value={type}>{t(proxyType(type))}</option>)}</FilterSelect>
<FilterSelect label={"Transport mode"} value={filters.transport} onValueChange={e => change('transport', e)}><option value="all">{t('All modes')}</option>{[...new Set([...Object.keys(transportNames), ...rows.map(r => transport(r).key)])].filter(key => !['unknown', 'na'].includes(key)).map(key => <option key={key} value={key}>{t(transportNames[key] || key)}</option>)}<option value="unknown">{t('Not reported')}</option><option value="na">{t('Not applicable')}</option></FilterSelect>
<FilterSelect label={"Task limit"} value={filters.tasks} onValueChange={e => change('tasks', e)}><option value="all">{t('All limits')}</option><option value="positive">{t('Positive limit')}</option><option value="zero">{t('Zero reported')}</option><option value="unknown">{t('Not reported / invalid')}</option></FilterSelect>
</FilterFields>} actions={<><GridViewMenu><select aria-label={t('Proxy sort order')} value={order} onChange={e => { setOrder(e.target.value); setPage(0) }}><option value="risk">{t('Issues first')}</option><option value="name">{t('Name A–Z')}</option><option value="tasks">{t('Highest task limit')}</option></select></GridViewMenu>
  {workers && <Button size="sm" asChild><Link href={proxiesHref + '/new/proxmox'}><Plus size={14} /><Trans>Add worker</Trans></Link></Button>}
</>}>
{view.count ? <div className={ops.tableScroll}><SortableGrid rows={view.allRows} columns={[{id:'name',value:r=>r.name},{id:'available',value:r=>r.state?.isOnline},{id:'transport',value:r=>transport(r).label},{id:'tasks',value:r=>taskLimit(r)},{id:'updates',value:r=>r.state?.isOutOfDate}]} key={order} onSortChange={()=>setPage(0)}>{(sortedRows)=>(<table className={cn(ops.table, styles.table)}><thead><tr><th>{t('Proxy / host')}</th><th>{t('Availability')}</th><th>{t('Transport policy')}</th><th>{t('Concurrent tasks')}</th><th>{t('Components')}</th><th><span className="sr-only"><Trans>{"Actions"}</Trans></span></th></tr></thead><tbody>{sortedRows.slice(view.current*15,(view.current+1)*15).map(row => <tr key={row.id}>
            <td><div className={styles.identity}><ServerCog size={17} /><div><Link className={ops.jobName} href={row.worker && !row.config && !row.state && workers ? workerHref(workers.sourceKey, row.worker.id) : proxyHref(row.id)}>{row.name}</Link><div className={ops.subtext}>{t(proxyType(row.type))}{row.host?.type && ` · ${row.host.type}`}</div><div className={styles.host} title={row.hostName}>{row.hostName}</div>{row.host?.isVBRLinuxAppliance === true && <small>{t('VBR Linux appliance')}</small>}</div></div></td>
            <td><Health row={row} /></td>
            <td><div className={styles.transport}><strong>{t(transport(row).label)}</strong>{row.type === 'ViProxy' && <small>{transport(row).key === 'Network' ? t('Network encryption') + ' · ' + t(flag(row.config?.server?.hostToProxyEncryption)) : t('NBD fallback') + ' · ' + t(networkFallback(row))}</small>}</div></td>
            <td><Tasks row={row} /></td><td><Updates row={row} /></td>
            <td><div className={styles.rowActions}>{(row.config || row.state) && <Link className={ops.inspect} href={proxyHref(row.id)} aria-label={t('Investigate {name}', {name:row.name})}><ArrowUpRight size={17} /></Link>}<Actions row={row} sourceKey={workers?.sourceKey} onAction={setAction} /></div></td>
          </tr>)}</tbody></table>)}</SortableGrid></div> : <Empty>{rows.length ? t('No matching records') : full ? t('No proxies or workers are configured on this source.') : t('No proxies or workers were returned in the available inventory.')}{filtered && <Button variant="outline" size="sm" onClick={() => { setFilters(defaultProxyFilters); setPage(0) }}>{t('Clear filters')}</Button>}</Empty>}
<Pager page={view.current} count={view.count} size={15} onChange={setPage} label="Proxies & workers" />
</FilterWorkspace></Panel>
      </>}
      <footer className={ops.footer}><span><span className={ops.dot} />{t('Snapshot')} {date(data?.fetchedAt)} · {loading ? t('Refreshing…') : t('Refreshes every 60 seconds while visible')}</span><span>{data && `VBR ${data.apiRevision} · `}{full ? t('Complete inventory') : t('Partial evidence')}</span></footer>
    </>}
    <Dialog open={!!action} onOpenChange={open => { if (!open && !pending) setAction(null) }}><DialogContent><DialogHeader><DialogTitle>{action?.type === 'remove' ? t('Remove proxy') : action?.type === 'enable' ? t('Enable proxy') : t('Disable proxy')}</DialogTitle><DialogDescription>{action?.type === 'remove' ? t('Remove this proxy role from VBR configuration. VBR validates dependencies and eligibility.') : action?.type === 'enable' ? t('Enable this proxy for task assignments on the connected VBR server.') : t('Disable this proxy for new task assignments. This reduces the proxy resources available to jobs.')} {' '}{t('Verify the proxy before continuing.')}</DialogDescription></DialogHeader><p className="text-sm break-words">{action?.row.name} · {action?.row.hostName}</p><code className="text-xs text-muted-foreground break-all">{action?.row.id}</code><DialogFooter><Button variant="outline" disabled={pending} onClick={() => setAction(null)}><Trans>{"Cancel"}</Trans></Button><Button variant={action?.type === 'remove' ? 'destructive' : 'default'} disabled={pending} onClick={runAction}>{pending ? t('Sending…') : action?.type === 'remove' ? t('Remove proxy') : action?.type === 'enable' ? t('Enable proxy') : t('Disable proxy')}</Button></DialogFooter></DialogContent></Dialog>
  </div>
}
