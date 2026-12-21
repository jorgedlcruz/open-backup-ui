"use client"
// Open Backup UI v1.6.0

import { pluginPlatforms } from '@/lib/inventory-catalog/platforms'
import { enrollmentDelays, enrollmentWindow, readProxmoxEnrollment, waitingForProxmoxEnrollment } from '@/lib/inventory-catalog/proxmox-enrollment'
import type { ServerInventory } from '@/lib/managed-servers/model'
import { Trans, useI18n } from '@/components/providers/i18n-provider'
import { FilterSelect } from '@/components/operations/filter-facet'
import { FilterCondition,FilterFields,GridViewMenu } from '@/components/operations/filter-fields'
import { FilterWorkspace } from '@/components/operations/filter-workspace'

import { SortableGrid } from '@/components/ui/sortable-grid'
import { useCallback,useEffect,useMemo,useState } from 'react'
import { useSearchParams } from 'next/navigation'

import { Empty,Loading,Notice,Pager,Panel,SearchBox,date,useEvidence,useRefresh } from '@/components/investigation/shared'
import ops from '@/components/operations/operations.module.css'
import { Button } from '@/components/ui/button'
import { veeamApi } from '@/lib/api/veeam-client'
import { validId } from '@/lib/investigation/model'
import { buildServers,componentPorts,defaultServerFilters,hostUpdate,matchesServer,roleKinds,roleNames,serverHref,serverIdentity,serverIssues,serverPage,serverType,type ServerFilters,type ServerIssue,type ServerRole,type ServerRow } from '@/lib/managed-servers/model'
import { cn } from '@/lib/utils'
import { ArrowLeft,ArrowUpRight,CircleHelp,Layers,RefreshCw,Server,TriangleAlert } from 'lucide-react'
import Link from 'next/link'
import styles from './server-operations.module.css'

type Tone = 'neutral' | 'danger' | 'warning' | 'success' | 'active'
function Badge({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const { t } = useI18n()
  return <span className={cn(ops.badge, ops[tone])}><span className={ops.dot} />{t(label)}</span>
}
function Availability({ row }: { row: ServerRow }) {
  const { t } = useI18n()
  return <Badge label={row.server.status || t("Not reported")} tone={row.server.status === 'Available' ? 'success' : row.server.status === 'Unavailable' ? 'danger' : 'neutral'} />
}
function Updates({ row }: { row: ServerRow }) {
  const { t, formatNumber } = useI18n()
  const update = hostUpdate(row.server), outdated = row.roles.filter(r => r.outdated === true).length
  return <div className={styles.updates}><Badge label={update.label} tone={update.tone} />{outdated > 0 && <small className={ops.warning}>{t('Outdated assigned resources')} · {formatNumber(outdated)}</small>}</div>
}
function RoleHealth({ role }: { role: ServerRole }) {
  const { t } = useI18n()
  if (!['proxy', 'repository'].includes(role.kind)) return <span className={styles.muted}>{t("Assignment only")}</span>
  return <div className={styles.badges}>
    <Badge label={role.online === true ? t("Online") : role.online === false ? t("Offline") : t("Availability unknown")} tone={role.online === true ? 'success' : role.online === false ? 'danger' : 'neutral'} />
    {role.disabled === true && <Badge label={t("Disabled")} tone="warning" />}
    <Badge label={role.outdated === true ? t("Update required") : role.outdated === false ? t("Components current") : t("Updates not reported")} tone={role.outdated === true ? 'warning' : 'neutral'} />
  </div>
}
const issueFilters: { value: ServerIssue; label: string }[] = [
  { value: 'all', label: 'All servers' }, { value: 'attention', label: 'Needs attention' }, { value: 'unavailable', label: 'Unavailable' },
  { value: 'updates', label: 'Updates required' }, { value: 'failed', label: 'Update failures' }, { value: 'updating', label: 'Checking / installing' },
  { value: 'roles', label: 'Role issues' }, { value: 'unknown', label: 'Missing evidence' },
]
const updateLabels: Record<string, string> = { CheckInProgress: 'Checking updates', Installing: 'Installing', LastInstallFailed: 'Installation failed', Available: 'Updates available', NotAvailable: 'No updates available', CheckUpdatesFailed: 'Update check failed', OutOfDate: 'Out of date' }
const roleScope = 'Roles cover backup-server and default-mount flags, proxy and repository hosts, explicit gateways, and mount-server assignments. Automatic gateway selection and component-port settings do not establish fixed roles.'

function ServerDetail({ row, rows }: { row: ServerRow; rows: ServerRow[] }) {
  const { t } = useI18n()
  const [query, setQuery] = useState(''), [page, setPage] = useState(0)
  const s = row.server, update = hostUpdate(s), issues = serverIssues(row), ports = componentPorts(s)
  const matching = row.roles.filter(r => `${roleNames[r.kind]} ${r.name} ${r.evidence}`.toLowerCase().includes(query.toLowerCase()))
  const current = Math.min(page, Math.max(0, Math.ceil(matching.length / 10) - 1))
  const parent = validId(s.parentHostId) ? rows.find(r => r.server.id === s.parentHostId)?.server : null
  const children = rows.filter(r => r.server.parentHostId === s.id)
  const findings = [
    issues.unavailable && t("VBR reports this managed server unavailable. Review host connectivity and the assigned resources below."),
    update.failed && t("The host update check or installation failed. VBR does not provide failure details in this inventory."),
    update.issue && !update.failed && t("VBR reports host updates available or out-of-date software."),
    row.roles.some(r => r.outdated === true) && t("At least one assigned proxy or repository reports outdated components."),
    issues.roles && t("At least one assigned proxy or repository is offline or disabled. This is separate from managed-server availability."),
    !row.rolesComplete && t("Role evidence is incomplete. The visible assignments may be a subset."),
    ...row.conflicts,
  ].filter(Boolean) as string[]
  const portText = (value?: number | null) => value != null && Number.isInteger(value) && value >= 0 && value <= 65535 ? value : t('Not reported')
  return <>
    {!!findings.length && <div className={styles.findings}><TriangleAlert size={18} /><ul>{findings.map(f => <li key={f}>{f}</li>)}</ul></div>}
    <div className={styles.detailGrid}>
      <Panel title="Availability & identity" subtitle="Managed-server availability is independent of each assigned resource.">
        <dl className={styles.facts}>
          <div><dt>{t("Availability")}</dt><dd><Availability row={row} /></dd></div>
          <div><dt>{t("Server type")}</dt><dd>{t(serverType(s.type))}{s.viHostType && ` · ${s.viHostType}`}</dd></div>
          <div><dt>{t("VBR Linux appliance")}</dt><dd>{s.isVBRLinuxAppliance === true ? t("Reported appliance") : s.isVBRLinuxAppliance === false ? t("No") : t("Not reported")}</dd></div>
          <div><dt><Trans>{"Description"}</Trans></dt><dd>{s.description || t("Not reported")}</dd></div>
          <div><dt>{t("Managed-server ID")}</dt><dd><code>{s.id}</code></dd></div>
          <div><dt>{t("Parent server")}</dt><dd>{validId(s.parentHostId) ? <Link className={ops.textLink} href={serverHref(s.parentHostId)}>{parent?.name || s.parentHostName || s.parentHostId}<ArrowUpRight size={13} /></Link> : t("Not reported")}</dd></div>
          {!!children.length && <div><dt>{t("Loaded child hosts")}</dt><dd className={styles.linkList}>{children.map(child => <Link key={child.server.id} href={serverHref(child.server.id)}>{child.server.name || child.server.id}<ArrowUpRight size={13} /></Link>)}</dd></div>}
        </dl>
      </Panel>
      <Panel title="Updates & maintenance" subtitle="Host update state and assigned-resource component reports retain their own scope.">
        <dl className={styles.facts}>
          <div><dt>{t("Host update state")}</dt><dd><Badge label={update.label} tone={update.tone} /></dd></div>
          <div><dt>{t("Automatic update deadline")}</dt><dd>{date(s.autoUpdateDeadline)}<small>{t("A reported schedule does not confirm installation or completion.")}</small></dd></div>
          <div><dt>{t("Outdated assigned resources")}</dt><dd>{row.roles.filter(r => r.outdated === true).length}<small>{t("Only proxies and directly hosted repositories with explicit update reports.")}</small></dd></div>
          <div><dt>{t("Missing resource update reports")}</dt><dd>{row.roles.filter(r => ['proxy', 'repository'].includes(r.kind) && r.outdated == null).length}</dd></div>
          <div><dt>{t("Component versions / failure logs")}</dt><dd>{t("Not exposed by these inventory endpoints")}</dd></div>
        </dl>
        <p className={ops.panelFoot}>{t("“No updates available” is a host update-check result. It does not certify every assigned component. Missing update state stays unreported.")}</p>
      </Panel>
    </div>
    <Panel title="Assigned roles & resources" subtitle={roleScope} action={<span className={ops.smallTag}>{row.roles.length} {t("REPORTED ASSIGNMENTS")}</span>}>
      <FilterWorkspace label="Assigned roles & resources filters" search={<><SearchBox label="Search assigned roles and resources" value={query} onChange={v => { setQuery(v); setPage(0) }} /></>} onClear={()=>{setQuery('');setPage(0)}} filters={null}>
{matching.length ? <div className={ops.tableScroll}><SortableGrid rows={matching} columns={[{id:'role',value:r=>roleNames[r.kind]},{id:'name',value:r=>r.name},{id:'evidence',value:r=>r.evidence},{id:'health',value:r=>r.online===false?"Offline":r.disabled?"Disabled":r.outdated?"Outdated":r.online===true?"Online":null}]} onSortChange={()=>setPage(0)}>{(matching)=>(<table className={cn(ops.table, styles.roleTable)}><thead><tr><th>{t("Role")}</th><th>{t("Assignment")}</th><th>{t("Evidence")}</th><th>{t("Resource status")}</th></tr></thead><tbody>{matching.slice(current * 10, current * 10 + 10).map(role => <tr key={role.key}><td>{t(roleNames[role.kind])}</td><td>{role.href ? <Link className={ops.textLink} href={role.href}>{role.name}<ArrowUpRight size={13} /></Link> : role.name}</td><td className={styles.muted}>{t(role.evidence)}</td><td><RoleHealth role={role} /></td></tr>)}</tbody></table>)}</SortableGrid></div> : <Empty>{query ? t("No assignments match this search.") : t("No assignments were returned by the loaded role sources.")}</Empty>}
<Pager page={current} count={matching.length} size={10} onChange={setPage} label="role assignments" />
<p className={ops.panelFoot}>{t("An assignment indicates configuration, not current use by a job. Investigate linked proxies and repositories for their operating details.")}</p>
</FilterWorkspace></Panel>
    <div className={styles.detailGrid}>
      <Panel title="Component ports" subtitle="Ports reported in the host configuration; service reachability is not measured here.">
        {ports.length ? <div className={ops.tableScroll}><SortableGrid rows={ports} columns={[{id:'component',value:r=>r.componentName},{id:'port',value:r=>r.port},{id:'source',value:r=>r.source}]}>{(ports)=>(<table className={ops.table}><thead><tr><th>{t("Component")}</th><th>{t("Port")}</th><th>{t("Source")}</th></tr></thead><tbody>{ports.map((c, index) => <tr key={index}><td>{c.componentName || t("Not reported")}</td><td>{portText(c.port)}</td><td>{t(c.source)}</td></tr>)}</tbody></table>)}</SortableGrid></div> : <Empty>{t("No component-port settings were returned.")}</Empty>}
        <dl className={styles.facts}><div><dt>{t("Network data-transfer ports")}</dt><dd>{portText(s.networkSettings?.portRangeStart)} – {portText(s.networkSettings?.portRangeEnd)}</dd></div><div><dt>{t("SSH data-transfer ports")}</dt><dd>{portText(s.sshSettings?.portRangeStart)} – {portText(s.sshSettings?.portRangeEnd)}</dd></div></dl>
      </Panel>
      <Panel title="Optional component configuration" subtitle="Configured optional components; this is not a version or installation-health inventory.">
        {s.optionalComponents?.optionalComponents?.length ? <ul className={styles.optional}>{s.optionalComponents.optionalComponents.map((c, index) => <li key={index}><strong>{c.displayName || c.optionalComponent || t("Not reported")}</strong>{c.displayName && c.optionalComponent && <small>{c.optionalComponent}</small>}</li>)}</ul> : <Empty>{s.optionalComponents?.optionalComponents ? t("No optional components are configured in the returned settings.") : t("Optional component settings were not reported.")}</Empty>}
      </Panel>
    </div>
  </>
}

function ProxmoxEnrollmentStatus({ data, loading, retry }: {
  data: ServerInventory; loading: boolean; retry: () => void
}) {
  const params = useSearchParams()
  const expected = useMemo(() => readProxmoxEnrollment(params, Date.now()), [params])
  const [attempt, setAttempt] = useState(0)
  const [stopped, setStopped] = useState(false)
  const awaiting = waitingForProxmoxEnrollment(expected, data)

  useEffect(() => {
    if (!expected || !awaiting || loading || stopped || attempt >= enrollmentDelays.length) return
    const deadline = expected.submitted + enrollmentWindow
    const delay = Math.min(enrollmentDelays[attempt], Math.max(0, deadline - Date.now()))
    const timer = window.setTimeout(() => {
      if (document.hidden || Date.now() >= deadline) {
        setStopped(true)
        return
      }
      setAttempt(value => value + 1)
      retry()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [attempt, awaiting, expected, loading, retry, stopped])

  if (!expected || !awaiting) return null
  const finished = stopped || (attempt >= enrollmentDelays.length && !loading)
  return <Notice><Trans values={{ host: expected.host }}>{finished
    ? 'VBR has not listed {host} yet. Check the registration session or refresh this view.'
    : 'Waiting for VBR to list {host} in managed servers.'}</Trans></Notice>
}

export function ServerOperations({ id, service, initialType = 'all' }: { id?: string; service?: string; initialType?: string }) {
  const { t, formatNumber } = useI18n()
  const { revision, refresh } = useRefresh()
  const [enrollmentRevision, setEnrollmentRevision] = useState(0)
  const retryEnrollment = useCallback(() => setEnrollmentRevision(value => value + 1), [])
  const load = useCallback((signal: AbortSignal) => veeamApi.getManagedServerInventory(signal), [])
  const { data, error, loading } = useEvidence(load, revision + enrollmentRevision)
  const rows = useMemo(() => data ? buildServers(data) : [], [data])
  const [filters, setFilters] = useState<ServerFilters>({...defaultServerFilters,type:initialType}), [order, setOrder] = useState('risk'), [page, setPage] = useState(0)
  const view = useMemo(() => serverPage(rows, filters, order, page), [rows, filters, order, page])
  const candidates = id ? rows.filter(r=>r.server.id===id && (!service || r.server.platformServiceDetails?.tag===service)) : []
  const selected = candidates.length===1 ? candidates[0] : null
  const counts = Object.fromEntries(issueFilters.map(f => [f.value, rows.filter(r => matchesServer(r, { ...defaultServerFilters, issue: f.value })).length]))
  const full = data && [data.servers, data.proxies, data.proxyStates, data.repositories, data.repositoryStates, data.mounts].every(e => e.complete)
  const filtered = Object.keys(filters).some(k => filters[k as keyof ServerFilters] !== defaultServerFilters[k as keyof ServerFilters])
  function change<K extends keyof ServerFilters>(key: K, value: ServerFilters[K]) { setFilters(current => ({ ...current, [key]: value })); setPage(0) }
  function quick(issue: ServerIssue) { setFilters({ ...defaultServerFilters, issue }); setPage(0) }
  return <div className={cn(ops.console, styles.page)}>
    <header className={ops.header}><div><h1>{id ? selected?.server.name || t('Server Details') : t('Managed Servers')}</h1><p>{id ? t('Availability, updates and assigned roles') : t('Find unavailable hosts, review component updates, and trace assigned roles.')}</p></div><div className={ops.headerActions}>{id && <Link className={ops.backLink} href="/vbr/infrastructure/managed-servers"><ArrowLeft size={14} />{t('All servers')}</Link>}{data && <span className={ops.source}><span className={ops.dot} />{data.sourceName}</span>}<Button variant="outline" size="sm" disabled={loading} onClick={refresh}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /><Trans>{"Refresh"}</Trans></Button></div></header>
    {error && <Notice error>{error}{data && ' ' + t('Showing the previous snapshot; this refresh failed.')}</Notice>}
    {!error && !id && data && filters.type === 'proxmox' && <ProxmoxEnrollmentStatus key={data.sourceKey}
      data={data} loading={loading} retry={retryEnrollment} />}
    {!data ? loading ? <Loading>{t('Loading inventory…')}</Loading> : <Empty>{t('Inventory is unavailable.')}</Empty> : <>
      {!!data.warnings.length && <details className={ops.warnings}><summary>{t('Data coverage notes')} · {formatNumber(data.warnings.length)}</summary><ul>{data.warnings.map(w => <li key={w}>{t(w)}</li>)}</ul></details>}
      {id ? selected ? <ServerDetail key={serverIdentity(selected.server)} row={selected} rows={rows} /> : candidates.length>1 ? <Panel title="Choose an appliance"><ul>{candidates.map(({server})=><li key={serverIdentity(server)}><Link className={ops.textLink} href={serverHref(server.id,server.platformServiceDetails?.tag)}>{server.platformServiceDetails?.name || server.name} · {t(server.status || t("Not reported"))}</Link></li>)}</ul></Panel> : <Empty>{data.servers.complete ? t('Server not found.') : t('Server not found. The inventory is incomplete.')}<Link className={ops.backLink} href="/vbr/infrastructure/managed-servers">{t('Server inventory')}</Link></Empty> : <>
        <div className={ops.metrics}>
          <button className={cn(ops.metric, styles.metric)} onClick={() => quick('all')}><div className={ops.metricLabel}><Trans>{"Managed Servers"}</Trans><Server size={17} /></div><div className={ops.metricValue}>{formatNumber(rows.length)}</div><p>{t('Available')} · {formatNumber(rows.filter(r => r.server.status === 'Available').length)}</p></button>
          <button className={cn(ops.metric, styles.metric)} onClick={() => quick('attention')}><div className={ops.metricLabel}>{t('Needs attention')}<TriangleAlert size={17} /></div><div className={cn(ops.metricValue, counts.attention ? ops.danger : ops.neutral)}>{formatNumber(counts.attention)}</div><p>{t('Unavailable')} · {formatNumber(counts.unavailable)} · {t('Update issues')} · {formatNumber(counts.updates)}</p></button>
          <button className={cn(ops.metric, styles.metric)} onClick={() => { setFilters({ ...defaultServerFilters, role: 'all' }); setOrder('roles'); setPage(0) }}><div className={ops.metricLabel}>{t('Assigned hosts')}<Layers size={17} /></div><div className={ops.metricValue}>{formatNumber(rows.filter(r => r.roles.length).length)}</div><p>{t('Sort by assignment count')}</p></button>
          <button className={cn(ops.metric, styles.metric)} onClick={() => quick('unknown')}><div className={ops.metricLabel}>{t('Missing evidence')}<CircleHelp size={17} /></div><div className={ops.metricValue}>{formatNumber(counts.unknown)}</div><p>{t('Unknown availability, updates, or role coverage')}</p></button>
        </div>
        <Panel title="Server inventory" action={<span className={ops.smallTag}>{t('Matching records')} · {formatNumber(view.count)}</span>}>
          <FilterWorkspace activeCount={Object.keys(filters).filter(k=>filters[k as keyof ServerFilters]!==defaultServerFilters[k as keyof ServerFilters]).length} label="Server inventory filters" search={<><SearchBox label="Search servers, roles, resources, or IDs" value={filters.query} onChange={v => change('query', v)} /></>} onClear={() => { setFilters(defaultServerFilters); setPage(0) }} filters={<FilterFields><FilterCondition>{issueFilters.map(f => <button key={f.value} aria-pressed={filters.issue === f.value} onClick={() => change('issue', f.value)} className={cn(styles.quickFilter, filters.issue === f.value && styles.selected)}>{t(f.label)}<span>{formatNumber(counts[f.value])}</span></button>)}</FilterCondition>
<FilterSelect label={"Server type"} value={filters.type} onValueChange={e => change('type', e)}><option value="all">{t('All types')}</option><option value="vmware">{t("VMware vSphere")}</option><option value="hyperv">{t("Microsoft Hyper-V")}</option>{pluginPlatforms.filter(p=>p.key===filters.type || rows.some(r=>p.servers.includes(r.server.type || ''))).map(p=><option value={p.key} key={p.key}>{p.name}</option>)}{[...new Set(rows.map(r => r.server.type || 'unknown'))].sort().map(type => <option key={type} value={type}>{type === 'unknown' ? t('Not reported') : t(serverType(type))}</option>)}</FilterSelect>
<FilterSelect label={"Assigned role"} value={filters.role} onValueChange={e => change('role', e)}><option value="all">{t('All roles')}</option>{Object.entries(roleNames).map(([key, name]) => <option key={key} value={key}>{t(name)}</option>)}<option value="none">{t('No assignments returned')}</option></FilterSelect>
<FilterSelect label={"Host updates"} value={filters.update} onValueChange={e => change('update', e)}><option value="all">{t('All update states')}</option>{Object.entries(updateLabels).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}<option value="unknown">{t('Not reported / invalid')}</option></FilterSelect>
</FilterFields>} actions={<><GridViewMenu><select aria-label={t('Server sort order')} value={order} onChange={e => { setOrder(e.target.value); setPage(0) }}><option value="risk">{t('Issues first')}</option><option value="name">{t('Name A–Z')}</option><option value="roles">{t('Most assignments')}</option></select></GridViewMenu></>}>
{view.count ? <div className={ops.tableScroll}><SortableGrid rows={view.allRows} columns={[{id:'name',value:r=>r.server.name || r.server.id},{id:'available',value:r=>r.server.status},{id:'updates',value:r=>r.server.updatesState},{id:'roles',value:r=>r.roles.length},{id:'issues',value:r=>r.roles.filter(role=>role.online===false || role.disabled===true).length}]} key={order} onSortChange={()=>setPage(0)}>{(sortedRows)=>(<table className={cn(ops.table, styles.table)}><thead><tr><th>{t('Managed server')}</th><th>{t('Availability')}</th><th>{t('Host / component updates')}</th><th>{t('Assigned roles')}</th><th>{t('Resource issues')}</th><th><span className="sr-only">{t('Investigate')}</span></th></tr></thead><tbody>{sortedRows.slice(view.current*15,(view.current+1)*15).map(row => {
            const offline = row.roles.filter(r => r.online === false).length, disabled = row.roles.filter(r => r.disabled === true).length
            return <tr key={serverIdentity(row.server)}><td><div className={styles.identity}><Server size={17} /><div><Link className={ops.jobName} href={serverHref(row.server.id,row.server.platformServiceDetails?.tag)}>{row.server.name || row.server.id}</Link><div className={ops.subtext}>{t(serverType(row.server.type))}{row.server.viHostType && ` · ${row.server.viHostType}`}</div>{row.server.isVBRLinuxAppliance === true && <small>{t('VBR Linux appliance')}</small>}<div className={styles.description} title={row.server.description || undefined}>{row.server.description || t('No description reported')}</div></div></div></td>
              <td><Availability row={row} /></td><td><Updates row={row} /></td><td><div className={styles.badges}>{roleKinds(row).map(kind => <Badge key={kind} label={roleNames[kind]} tone="active" />)}</div>{!row.roles.length && <span className={styles.muted}>{t('No assignments returned')}</span>}<small className={styles.coverage}>{t('Role assignments')} · {formatNumber(row.roles.length)}{!row.rolesComplete && ' · ' + t('Partial evidence')}{!!row.conflicts.length && ' · ' + t('Conflicting host references')}</small></td>
              <td><div className={styles.badges}>{offline > 0 && <Badge label={t('Offline') + ' · ' + formatNumber(offline)} tone="danger" />}{disabled > 0 && <Badge label={t('Disabled') + ' · ' + formatNumber(disabled)} tone="warning" />}{!offline && !disabled && <span className={styles.muted}>{t('None reported')}</span>}</div></td>
              <td><Link className={ops.inspect} href={serverHref(row.server.id,row.server.platformServiceDetails?.tag)} aria-label={t('Investigate {name}', {name:row.server.name || row.server.id})}><ArrowUpRight size={17} /></Link></td></tr>
          })}</tbody></table>)}</SortableGrid></div> : <Empty>{rows.length ? t('No matching records') : data.servers.complete ? t('No managed servers were returned by this source.') : t('No servers were returned in the available inventory.')}{filtered && <Button variant="outline" size="sm" onClick={() => { setFilters(defaultServerFilters); setPage(0) }}>{t('Clear filters')}</Button>}</Empty>}
<Pager page={view.current} count={view.count} size={15} onChange={setPage} label="servers" />
</FilterWorkspace></Panel>
      </>}
      <footer className={ops.footer}><span><span className={ops.dot} />{t('Snapshot')} {date(data.fetchedAt)} · {loading ? t('Refreshing…') : t('Refreshes every 60 seconds while visible')}</span><span>VBR {data.apiRevision} · {full ? t('Complete inventory') : t('Partial evidence')}</span></footer>
    </>}
  </div>
}
