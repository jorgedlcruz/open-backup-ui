'use client'
// Open Backup UI v1.6.0

import { Trans, useI18n } from '@/components/providers/i18n-provider'
import { FilterSelect } from '@/components/operations/filter-facet'
import { FilterCondition,FilterFields,GridColumnFields,GridViewMenu } from '@/components/operations/filter-fields'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { SortableGrid } from '@/components/ui/sortable-grid'
import { useCallback,useEffect,useState } from 'react'

import { date,Loading,Pager,Panel,useEvidence } from '@/components/investigation/shared'
import ops from '@/components/operations/operations.module.css'
import { Button } from '@/components/ui/button'
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator,DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { Export } from '@/components/vbm-jobs/shared'
import { assignedPermissions,assignments,emptyFilters,filterRoles,filterUsers,isGroup,roleIssueLabels,roleIssues,roleKind,userIssueLabels,userIssues,type Filters,type RoleRow,type Snapshot,type User } from '@/lib/identity/model'
import { cn } from '@/lib/utils'
import { ArrowUpDown,Eye,KeyRound,MoreHorizontal,Plus,RefreshCw,Search,Shield,ShieldCheck,TriangleAlert,UserRound,Users } from 'lucide-react'
import Link from 'next/link'
import { IdentityActionDialog,type IdentityAction } from './identity-actions'
import { RoleDialog,UserDialog } from './identity-details'
import styles from './identity.module.css'
import { Flag,identityRequest } from './shared'
import { IdentityTabs } from './applications-tabs'

const userColumns = [{ id: 'name', name: 'Account' }, { id: 'type', name: 'Type' }, { id: 'roles', name: 'Assigned roles' }, { id: 'mfa', name: 'MFA status' }, { id: 'service', name: 'Service account' }]
const roleColumns = [{ id: 'name', name: 'Role' }, { id: 'description', name: 'Description' }, { id: 'kind', name: 'Kind' }, { id: 'assignments', name: 'Assignments' }, { id: 'permissions', name: 'Permissions' }]
const count = (length: number, complete: boolean) => complete ? length.toLocaleString() : length ? `${length.toLocaleString()}+` : 'Unknown'

export function IdentityConsole({ mode, initialRole = 'all' }: { mode: 'users' | 'roles'; initialRole?: string }) {
  const { t } = useI18n()
  const [revision, setRevision] = useState(0), [filters, setFilters] = useState<Filters>({ ...emptyFilters, role: initialRole })
  const [page, setPage] = useState(0), [sort, setSort] = useState('name'), [visible, setVisible] = useState((mode === 'users' ? userColumns : roleColumns).map(column => column.id))
  const [action, setAction] = useState<IdentityAction | null>(null), [user, setUser] = useState<User | null>(null), [role, setRole] = useState<RoleRow | null>(null), [notice, setNotice] = useState<string | null>(null)
  const load = useCallback((signal: AbortSignal) => identityRequest('', signal) as Promise<Snapshot>, [])
  const { data, error, loading } = useEvidence(load, revision)
  useEffect(() => { setFilters({ ...emptyFilters, role: initialRole }); setPage(0) }, [initialRole])
  const change = (patch: Partial<Filters>) => { setFilters(value => ({ ...value, ...patch })); setPage(0) }
  const labels = mode === 'users' ? userIssueLabels : roleIssueLabels
  const columns = mode === 'users' ? userColumns : roleColumns
  const users = data ? filterUsers(data, filters).sort((a,b) => sort === 'roles' ? (b.roles?.length ?? -1) - (a.roles?.length ?? -1) : (sort === 'desc' ? -1 : 1) * a.name.localeCompare(b.name)) : []
  const roles = data ? filterRoles(data, filters).sort((a,b) => sort === 'permissions' ? (b.permissions.complete ? b.permissions.data.length : -1) - (a.permissions.complete ? a.permissions.data.length : -1) : (sort === 'desc' ? -1 : 1) * a.name.localeCompare(b.name)) : []
  const total = mode === 'users' ? users.length : roles.length, currentPage = Math.min(page, Math.max(0, Math.ceil(total / 20) - 1))
  const editable = !!data && !loading && !error
  const issueCount = (issue: string) => !data ? 0 : mode === 'users' ? data.users.data.filter(user => issue === 'all' || userIssues(user, data.roles.data).includes(issue)).length : data.roles.data.filter(role => issue === 'all' || roleIssues(role, data.users).includes(issue)).length
  const warnings = data ? [data.users.error, data.roles.error, data.settingsError, data.roles.data.some(role => !role.permissions.complete) ? 'Some role permissions are unavailable or outside the 200-role summary limit. Open a role to inspect it directly.' : null].filter(Boolean) : []
  const exportRows = data ? mode === 'users' ? users.map(row => ({ id: row.id, name: row.name, type: row.type, roles: row.roles?.map(role => ({ id: role.id, name: role.name })) ?? null, mfaEnabled: row.mfaEnabled, isServiceAccount: row.isServiceAccount, enabled: row.enabled, review: userIssues(row, data.roles.data).map(id => labels[id]) })) : roles.map(row => ({ id: row.id, name: row.name, description: row.description, isBuiltIn: row.isBuiltIn, permissions: row.permissions.data, permissionsComplete: row.permissions.complete, assignments: assignments(row, data.users).users.map(user => user.name), assignmentsComplete: assignments(row, data.users).complete })) : []

  return <div className={cn(ops.console, styles.page, 'ph-no-capture')}>
    <header className={ops.header}><div><h1>{mode === 'users' ? 'Users & groups' : 'Roles & permissions'}</h1><p>{mode === 'users' ? 'Investigate account access, MFA and service-account exemptions.' : 'Inspect permission inventories, account assignments and custom access scopes.'}</p></div><div className={styles.actions}><Button variant="outline" disabled={loading || !!action} onClick={() => { setRevision(value => value + 1); setNotice(null); setUser(null); setRole(null) }}><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /><Trans>{"Refresh"}</Trans></Button>{mode === 'users' && <Button disabled={!editable || !data?.roles.complete} onClick={() => setAction({ kind: 'add' })}><Plus size={14} />Add User</Button>}</div></header>
    <div className={ops.toolbar}><IdentityTabs selected={mode}/><span className={styles.source}>{data ? `${data.sourceName} · ${date(data.fetchedAt)}` : t('VBR source')}</span></div>
    {error && <div className={ops.notice} role="alert"><TriangleAlert size={18} /><div>{error}{data && <p>Previously loaded evidence is retained. Refresh successfully before making changes.</p>}</div><Button variant="outline" onClick={() => setRevision(value => value + 1)}><Trans>{"Retry"}</Trans></Button><Link href="/connect">Connect source</Link></div>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {!data ? loading ? <Loading>Reading users, roles and permissions…</Loading> : <div className={ops.empty}>Identity evidence is unavailable. Connect a VBR source and retry.</div> : <>
      {!!warnings.length && <details className={ops.warnings}><summary>{warnings.length} evidence notice(s)</summary><ul>{warnings.map((warning,index) => <li key={index}>{warning}</li>)}</ul></details>}
      <div className={cn(ops.metrics, styles.metrics)} aria-label="Identity summary">{mode === 'users' ? <>
        <div className={ops.metric}><div className={ops.metricLabel}>Accounts<Users size={16} /></div><strong>{count(data.users.data.length, data.users.complete)}</strong><p>{data.users.data.filter(isGroup).length} reported groups · members not expanded</p></div>
        <button className={ops.metric} onClick={() => change({ issue: 'mfa-off' })}><div className={ops.metricLabel}>MFA not enabled<Shield size={16} /></div><strong className={issueCount('mfa-off') ? ops.warning : ''}>{count(issueCount('mfa-off'), data.users.complete && data.users.data.every(user => user.mfaEnabled !== null && user.isServiceAccount !== null && !!user.type))}</strong><p>Non-service users with an explicit false flag</p></button>
        <button className={ops.metric} onClick={() => change({ issue: 'service' })}><div className={ops.metricLabel}>Service accounts<KeyRound size={16} /></div><strong>{count(issueCount('service'), data.users.complete && data.users.data.every(user => user.isServiceAccount !== null))}</strong><p>Review intentional MFA exemptions</p></button>
        <button className={ops.metric} onClick={() => change({ issue: 'identity-admin' })}><div className={ops.metricLabel}>Identity management<ShieldCheck size={16} /></div><strong>{count(issueCount('identity-admin'), data.users.complete && data.users.data.every(user => assignedPermissions(user, data.roles.data).complete))}</strong><p>Accounts with reported identity-changing permissions</p></button>
      </> : <>
        <div className={ops.metric}><div className={ops.metricLabel}><Trans>{"Roles"}</Trans><KeyRound size={16} /></div><strong>{count(data.roles.data.length, data.roles.complete)}</strong><p>Role definitions returned by VBR</p></div>
        <button className={ops.metric} onClick={() => change({ type: 'Built-in' })}><div className={ops.metricLabel}>Built-in roles<ShieldCheck size={16} /></div><strong>{count(data.roles.data.filter(role => role.isBuiltIn === true).length, data.roles.complete && data.roles.data.every(role => role.isBuiltIn !== null))}</strong><p>Reported built-in definitions</p></button>
        <button className={ops.metric} onClick={() => change({ type: 'Custom' })}><div className={ops.metricLabel}>Custom roles<Shield size={16} /></div><strong>{count(data.roles.data.filter(role => role.isBuiltIn === false).length, data.roles.complete && data.roles.data.every(role => role.isBuiltIn !== null))}</strong><p>Open a role to inspect access scopes</p></button>
        <button className={ops.metric} onClick={() => change({ issue: 'unknown' })}><div className={ops.metricLabel}>Evidence to review<TriangleAlert size={16} /></div><strong className={issueCount('unknown') ? ops.warning : ''}>{data.roles.complete || data.roles.data.length ? issueCount('unknown') : 'Unknown'}</strong><p>Unreported kind, permissions or assignments</p></button>
      </>}</div>
      <div className={styles.policy}><ShieldCheck size={23} /><div><h2>Server MFA policy <Flag value={data.mfaEnabled} on="Enforced" off="Not enforced" /></h2><p>Service accounts are exempt. Per-account MFA flags are shown separately; group membership and directory-account health are not inferred.</p></div><label className={styles.mfaToggle}>Enforce MFA<Switch checked={data.mfaEnabled === true} disabled={!editable || data.mfaEnabled === null} onCheckedChange={enabled => setAction({ kind: 'mfa', enabled })} /></label></div>
      <Panel title={mode === 'users' ? 'Account inventory' : 'Role inventory'} subtitle="Review filters identify evidence to investigate; they do not establish a security breach.">
        <FilterWorkspace label="Account inventory filters" search={<><label className={styles.search}><Search size={14} /><input aria-label={mode === 'users' ? 'Search accounts' : 'Search roles and permissions'} placeholder={mode === 'users' ? 'Find an account or role…' : 'Find a role or permission…'} value={filters.query} onChange={event => change({ query: event.target.value })} /></label></>} onClear={() => { setFilters(emptyFilters); setPage(0) }} filters={<FilterFields><FilterCondition>{Object.entries(labels).map(([id,label]) => <button key={id} aria-pressed={filters.issue === id} className={filters.issue === id ? ops.filterSelected : ''} onClick={() => change({ issue: id })}>{label}<span>{issueCount(id)}</span></button>)}</FilterCondition>
<FilterSelect label={mode === 'users' ? 'Principal type' : 'Role kind'} value={filters.type} onValueChange={event => change({ type: event })}><option value="all">{mode === 'users' ? 'All principal types' : 'All role kinds'}</option>{(mode === 'users' ? [...new Set(data.users.data.map(user => user.type).filter(Boolean))].sort() : ['Built-in','Custom','Unknown']).map(value => <option key={value}>{value}</option>)}</FilterSelect>
{mode === 'users' && <><FilterSelect label={"Assigned role"} value={filters.role} onValueChange={event => change({ role: event })}><option value="all">All assigned roles</option>{filters.role !== 'all' && !data.roles.data.some(role => role.id === filters.role) && <option value={filters.role}>Role {filters.role} · not in catalog</option>}{data.roles.data.map(role => <option key={role.id} value={role.id}>{role.name || role.id}</option>)}</FilterSelect></>}
{mode === 'users' && <><FilterSelect label={"Account MFA status"} value={filters.mfa} onValueChange={event => change({ mfa: event })}><option value="all">All MFA states</option><option value="enabled">MFA enabled</option><option value="disabled">MFA not enabled</option><option value="unknown">Unknown MFA</option></FilterSelect></>}
<span>{total} matching {mode === 'users' ? 'accounts' : 'roles'}</span></FilterFields>} actions={<><GridViewMenu><label className={styles.sort}><ArrowUpDown size={13} /><select aria-label="Sort identity records" value={sort} onChange={event => { setSort(event.target.value); setPage(0) }}><option value="name">Name A–Z</option><option value="desc">Name Z–A</option><option value={mode === 'users' ? 'roles' : 'permissions'}>{mode === 'users' ? 'Most assigned roles' : 'Most reported permissions'}</option></select></label>
<GridColumnFields columns={columns} visible={visible} onChange={setVisible} /></GridViewMenu><Export rows={exportRows} name={`vbr-identity-${mode}`} /></>}>
<div className={ops.tableScroll} role="region" aria-label={mode === 'users' ? 'Account inventory table' : 'Role inventory table'} tabIndex={0}><SortableGrid rows={mode === 'users' ? users : roles} columns={columns.filter(column=>visible.includes(column.id)).map(column=>({id:column.id,value:(r:(typeof users[number])|(typeof roles[number]))=>({name:r.name,type:'type' in r?r.type:null,roles:'roles' in r?r.roles?.length:null,mfa:'mfaEnabled' in r?r.mfaEnabled:null,service:'isServiceAccount' in r?r.isServiceAccount:null,description:'description' in r?r.description:null,kind:'isBuiltIn' in r?roleKind(r):null,assignments:'permissions' in r?assignments(r,data.users).users.length:null,permissions:'permissions' in r&&r.permissions.complete?r.permissions.data.length:null} as Record<string,unknown>)[column.id]}))} key={mode+sort} onSortChange={()=>setPage(0)}>{(records)=>(<table className={cn(ops.table, styles.table)}><thead><tr>{columns.filter(column => visible.includes(column.id)).map(column => <th key={column.id}>{column.name}</th>)}<th><Trans>{"Actions"}</Trans></th></tr></thead><tbody>{mode === 'users' ? (records as typeof users).slice(currentPage * 20, currentPage * 20 + 20).map(row => <tr key={row.id}>
          {visible.includes('name') && <td><button className={styles.name} onClick={() => setUser(row)}><UserRound size={15} />{row.name || 'Unnamed account'}</button><p className={styles.sub}>{row.id}</p></td>}
          {visible.includes('type') && <td>{row.type || 'Unknown'}</td>}
          {visible.includes('roles') && <td><div className={styles.roleBadges}>{row.roles?.map(assigned => { const found = data.roles.data.find(role => role.id === assigned.id); return <button key={assigned.id} disabled={!found} className={cn(ops.badge, ops.neutral)} onClick={() => { if (found) setRole(found) }}>{assigned.name || assigned.id}</button> })}{row.roles === null ? 'Unknown' : row.roles.length === 0 ? 'No roles reported' : ''}</div></td>}
          {visible.includes('mfa') && <td><Flag value={row.mfaEnabled} on="Enabled" off="Not enabled" /><p className={styles.sub}>{row.isServiceAccount === true ? 'Service-account exemption' : isGroup(row) ? 'Group flag · members not expanded' : 'Per-account API flag'}</p></td>}
          {visible.includes('service') && <td><Switch aria-label={`Service account mode for ${row.name}`} checked={row.isServiceAccount === true} disabled={!editable || row.isServiceAccount === null} onCheckedChange={enabled => setAction({ kind: 'service', user: row, enabled })} /><p className={styles.sub}>{row.isServiceAccount === null ? 'Unknown' : row.isServiceAccount ? 'Service account' : 'Standard account'}</p></td>}
          <td><DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" size="sm" aria-label={`Actions for ${row.name}`}><MoreHorizontal size={14} /><Trans>{"Actions"}</Trans></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => setUser(row)}>Inspect access</DropdownMenuItem><DropdownMenuItem disabled={!editable || !data.roles.complete || row.roles === null} onSelect={() => setAction({ kind: 'roles', user: row })}>Edit Roles</DropdownMenuItem><DropdownMenuItem disabled={!editable || isGroup(row)} onSelect={() => setAction({ kind: 'reset-mfa', user: row })}>{isGroup(row) ? 'Reset MFA · users only' : 'Reset MFA'}</DropdownMenuItem><DropdownMenuSeparator /><DropdownMenuItem className="text-destructive" disabled={!editable} onSelect={() => setAction({ kind: 'delete', user: row })}>Delete User</DropdownMenuItem></DropdownMenuContent></DropdownMenu></td>
        </tr>) : (records as typeof roles).slice(currentPage * 20, currentPage * 20 + 20).map(row => { const assigned = assignments(row, data.users); return <tr key={row.id}>
          {visible.includes('name') && <td><button className={styles.name} onClick={() => setRole(row)}><Shield size={15} />{row.name || 'Unnamed role'}</button><p className={styles.sub}>{row.id}</p></td>}
          {visible.includes('description') && <td className={styles.description}>{row.description || 'Not reported'}</td>}
          {visible.includes('kind') && <td><span className={cn(ops.badge, row.isBuiltIn === null ? ops.warning : ops.neutral)}>{roleKind(row)}</span></td>}
          {visible.includes('assignments') && <td><Link className={styles.link} href={`/settings/identity/users?role=${row.id}`}>{count(assigned.users.length, assigned.complete)} accounts</Link><p className={styles.sub}>Explicit assignments</p></td>}
          {visible.includes('permissions') && <td>{row.permissions.complete ? row.permissions.data.length.toLocaleString() : 'Unknown'}<p className={styles.sub}>{roleIssues(row, data.users).includes('identity-admin') ? 'Includes identity management' : row.permissions.complete ? 'API permission names' : 'Open role to retry'}</p></td>}
          <td><Button variant="outline" size="sm" onClick={() => setRole(row)}><Eye size={14} />View Permissions</Button></td>
        </tr> })}</tbody></table>)}</SortableGrid></div>
{!total && <div className={ops.empty}>{(mode === 'users' ? data.users.complete : data.roles.complete) ? 'No records match these filters.' : 'No matching records in the available evidence. Review the read notices above.'}</div>}
<Pager page={currentPage} count={total} size={20} onChange={setPage} label="identity records" />
</FilterWorkspace></Panel>
      <footer className={ops.footer}><span><Shield size={12} />VBR identity · explicit assignments and API evidence</span><span>Group membership and OS administrator access are not expanded</span></footer>
      {action && <IdentityActionDialog action={action} snapshot={data} onClose={() => setAction(null)} onSaved={accepted => { setAction(null); setUser(null); setRole(null); setNotice(accepted ? 'VBR accepted the action. Refreshing identity evidence…' : null); setRevision(value => value + 1) }} />}
      {user && !action && <UserDialog user={user} snapshot={data} onClose={() => setUser(null)} onRole={role => { setUser(null); setRole(role) }} />}
      {role && !action && <RoleDialog key={`${data.sourceKey}:${role.id}`} role={role} snapshot={data} onClose={() => setRole(null)} />}
    </>}
  </div>
}
