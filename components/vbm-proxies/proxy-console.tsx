'use client'
// Open Backup UI v1.6.0
import { useVbmPresentation } from '@/components/vbm-jobs/presentation'

import { Trans } from '@/components/providers/i18n-provider'
import { FilterSelect } from '@/components/operations/filter-facet'
import { FilterCondition,FilterFields,GridColumnFields,GridViewMenu } from '@/components/operations/filter-fields'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { SortableGrid } from '@/components/ui/sortable-grid'
import { useCallback,useState } from 'react'

import { Empty,Loading,Notice,Pager,Panel,SearchBox,useEvidence } from '@/components/investigation/shared'
import ops from '@/components/operations/operations.module.css'
import { Button } from '@/components/ui/button'
import shared from '@/components/vbm-dashboard/vbm-dashboard.module.css'
import { Export,MultiFilter } from '@/components/vbm-jobs/shared'
import { veeamApi } from '@/lib/api/veeam-client'
import { cn } from '@/lib/utils'
import { emptyFilters,filterRows,issues,jobCount,matches,proxyRow,taskLimit,type Filters } from '@/lib/vbm-proxies/model'
import { Activity,ArrowUpRight,PackageCheck,Server,ShieldAlert } from 'lucide-react'
import Link from 'next/link'
import styles from './proxies.module.css'
import { Availability,Component,EvidenceNotices,ProxyActions,Refresh,Resource,Roles,useProxyRefresh } from './shared'

const columns=[{id:'name',name:'Proxy'},{id:'availability',name:'Availability'},{id:'platform',name:'Type / OS'},{id:'cpu',name:'CPU'},{id:'memory',name:'Memory'},{id:'version',name:'Components'},{id:'roles',name:'Roles'},{id:'limits',name:'Concurrent tasks'},{id:'issues',name:'Dependencies / issues'}]
export function ProxyConsole() {
  const { t, localLabel, diagnostic, date, localCount:count } = useVbmPresentation()

  const refresh=useProxyRefresh(),[filters,setFilters]=useState<Filters>(emptyFilters),[page,setPage]=useState(0),[visible,setVisible]=useState(columns.map(column=>column.id))
  const load=useCallback(async(signal:AbortSignal)=>{refresh.busy.current=true;try{return await veeamApi.getVBMProxyOperations(undefined,signal)}finally{refresh.busy.current=false}},[refresh.busy])
  const {data,error,loading}=useEvidence(load,refresh.revision),update=(patch:Partial<Filters>)=>{setFilters(old=>({...old,...patch}));setPage(0)}
  if(!data)return <div className={ops.console}><header className={ops.header}><div><h1><Trans>{"Backup Proxies"}</Trans></h1></div><Button variant="outline" disabled={loading} onClick={refresh.refresh}><Trans>{"Refresh"}</Trans></Button></header>{error ? <Notice error>{diagnostic(error)}</Notice>:<Loading>{t("Loading proxy availability, components and dependencies…")}</Loading>}</div>
  const all=data.proxies.data.map(proxy=>proxyRow(data,proxy)),rows=filterRows(all,filters),current=Math.min(page,Math.max(0,Math.ceil(rows.length/10)-1))
  return <div className={cn(ops.console,styles.page)}><header className={ops.header}><div><h1><Trans>{"Backup Proxies"}</Trans></h1><p className={ops.subtitle}>{t("Investigate proxy availability, component builds and resource pressure across your backup infrastructure.")}</p></div><Refresh state={refresh} loading={loading}/></header>
    <EvidenceNotices data={data} error={error} loading={loading}/>
    <div className={ops.metrics}><button className={cn(ops.metric,shared.metric)} onClick={()=>update({issue:'all'})}><div className={ops.metricLabel}><Trans>{"Backup Proxies"}</Trans><Server size={17}/></div><div className={ops.metricValue}>{count(data.proxies)}</div><p>{all.filter(row=>row.state.maintenance).length} {t("in maintenance ·")} {new Set(all.flatMap(row=>row.proxy.proxyPoolId ? [row.proxy.proxyPoolId]:[])).size} {t("reported pools")}</p></button><button className={cn(ops.metric,shared.metric)} onClick={()=>update({issue:'unavailable'})}><div className={ops.metricLabel}>{t("Unavailable / unknown")}<Activity size={17}/></div><div className={cn(ops.metricValue,all.some(row=>!row.state.ready) && ops.warning)}>{count(data.proxies,all.filter(row=>!row.state.ready).length)}</div><p>{all.filter(row=>row.state.ready).length} {t("available ·")} {all.filter(row=>row.state.offline).length} {' '}<Trans>{"Offline"}</Trans></p></button><button className={cn(ops.metric,shared.metric)} onClick={()=>update({issue:'updates'})}><div className={ops.metricLabel}>{t("Component review")}<PackageCheck size={17}/></div><div className={cn(ops.metricValue,all.some(row=>row.update.review) && ops.warning)}>{count(data.proxies,all.filter(row=>row.update.review).length)}</div><p>{all.filter(row=>row.update.state==='matching').length} {t("match server ·")} {all.filter(row=>row.update.state==='unknown').length} {' '}<Trans>{"Unknown"}</Trans></p></button><button className={cn(ops.metric,shared.metric)} onClick={()=>update({issue:'attention'})}><div className={ops.metricLabel}>{t("Need investigation")}<ShieldAlert size={17}/></div><div className={cn(ops.metricValue,all.some(row=>row.issues.length) && ops.warning)}>{count(data.proxies,all.filter(row=>row.issues.length).length)}</div><p>{all.filter(row=>row.pressure.length).length} {t("resource pressure ·")} {all.filter(row=>row.attention.length).length} {t("with job issues")}</p></button></div>
    <Panel title="Proxy health" subtitle="Open a proxy to trace its repository and job dependencies. All reported roles and resource measurements remain available." action={<Export rows={rows.map(row=>({...row.proxy,componentStatus:row.update.label,issues:row.issues,dependentRepositories:row.repositories.length,dependentJobs:row.jobs.length,dependencyComplete:row.dependencyComplete,concurrentTaskLimit:null}))} name="microsoft365-proxies"/>}>
      <FilterWorkspace label="Proxy health filters" search={<><SearchBox label="Search proxies, roles, repositories or jobs" value={filters.query} onChange={query=>update({query})}/></>} onClear={()=>{setFilters(current=>({...emptyFilters,sort:current.sort}));setPage(0)}} filters={<FilterFields><FilterCondition>{issues.map(([id,label])=><button key={id} aria-pressed={filters.issue===id} onClick={()=>update({issue:id})}>{t(label)}<span>{count(data.proxies,all.filter(row=>matches(row,id)).length)}</span></button>)}</FilterCondition>
<MultiFilter label="Status" options={[...new Set(all.map(row=>row.proxy.status || 'Not reported'))].map(name=>({id:name,name:localLabel(name)}))} selected={filters.statuses} onChange={statuses=>update({statuses})}/>
<MultiFilter label="Roles" options={[...new Set(all.flatMap(row=>row.proxy.role || []))].map(name=>({id:name,name:localLabel(name)}))} selected={filters.roles} onChange={roles=>update({roles})}/>
<FilterSelect label={"Operating system"} value={filters.os} onValueChange={event=>update({os:event})}><option value="all">{t("All")}</option>{[...new Set(all.map(row=>row.proxy.operatingSystem || 'Not reported'))].map(value=><option key={value} value={value}>{localLabel(value)}</option>)}</FilterSelect>
<FilterSelect label={"Type"} value={filters.type} onValueChange={event=>update({type:event})}><option value="all">{t("All types")}</option>{[...new Set(all.map(row=>row.proxy.type || 'Not reported'))].map(value=><option key={value} value={value}>{localLabel(value)}</option>)}</FilterSelect></FilterFields>} actions={<><GridViewMenu><label>{t("Sort")}<select aria-label={t("Proxy sort order")} value={filters.sort} onChange={event=>update({sort:event.target.value as Filters['sort']})}><option value="name">{t("Name")}</option><option value="issues">{t("Most issues")}</option><option value="cpu">{t("Highest CPU")}</option><option value="memory">{t("Highest memory")}</option></select></label>
<GridColumnFields columns={columns} visible={visible} onChange={setVisible}/></GridViewMenu></>}>
{rows.length ? <div className={ops.tableScroll} role="region" aria-label={t("Microsoft 365 proxies")} tabIndex={0}><SortableGrid rows={rows} columns={columns.filter(column=>visible.includes(column.id)).map(column=>({id:column.id,kind:'auto' as const,value:(r:typeof rows[number])=>({name:r.proxy.hostName || r.proxy.id,availability:r.proxy.status,platform:r.proxy.type,cpu:r.proxy.cpuUsagePercent,memory:r.proxy.memoryUsagePercent,version:r.update.label,roles:r.proxy.role?.join(", "),limits:null,issues:r.issues.length} as Record<string,unknown>)[column.id]}))} key={filters.sort} onSortChange={()=>setPage(0)}>{(rows)=>(<table className={cn(ops.table,styles.table)}><thead><tr>{columns.filter(column=>visible.includes(column.id)).map(column=><th key={column.id}>{t(column.name)}</th>)}<th><Trans>{"Actions"}</Trans></th></tr></thead><tbody>{rows.slice(current*10,current*10+10).map(row=><tr key={row.proxy.id}>
        {visible.includes('name') && <td><Link className={cn(ops.jobName,styles.name)} href={`/vbm/infrastructure/proxies/${encodeURIComponent(row.proxy.id)}`}>{row.proxy.hostName || row.proxy.id}</Link><p className={shared.sub}>{row.proxy.fqdn || t("FQDN not reported")}</p><p className={shared.sub}>{row.proxy.description}</p></td>}
        {visible.includes('availability') && <td><Availability row={row}/></td>}{visible.includes('platform') && <td>{row.proxy.type || t("Type not reported")}<p className={shared.sub}>{row.proxy.operatingSystem || t("OS not reported")}</p></td>}
        {visible.includes('cpu') && <td><Resource value={row.proxy.cpuUsagePercent} label={t("{name} · CPU usage", { name: row.proxy.hostName || row.proxy.id })}/></td>}{visible.includes('memory') && <td><Resource value={row.proxy.memoryUsagePercent} label={t("{name} · Memory usage", { name: row.proxy.hostName || row.proxy.id })}/></td>}
        {visible.includes('version') && <td><Component row={row}/></td>}{visible.includes('roles') && <td><Roles proxy={row.proxy}/></td>}
        {visible.includes('limits') && <td><span className={ops.neutral}>{t(taskLimit.label)}</span>{row.proxy.threadsNumber!==null && <p className={shared.sub}>{row.proxy.threadsNumber} {t("legacy processing threads")}</p>}</td>}
        {visible.includes('issues') && <td><p>{count(data.repositories,row.repositories.length)} {t("repositories ·")} {localLabel(jobCount(row))} {t("jobs")}</p>{row.issues.length ? row.issues.map(issue=><p key={issue} className={cn(shared.sub,ops.warning)}>{localLabel(issue)}</p>):<p className={cn(shared.sub,ops.success)}>{t("No issues")}</p>}</td>}
        <td><div className={styles.actions}><Link className={ops.textLink} href={`/vbm/infrastructure/proxies/${encodeURIComponent(row.proxy.id)}`}>{t("Investigate")}<ArrowUpRight size={12}/></Link><ProxyActions proxy={row.proxy} onRefresh={refresh.refresh}/></div></td>
      </tr>)}</tbody></table>)}</SortableGrid></div>:<Empty>{t("No proxies match these filters.")}</Empty>}
<Pager page={current} count={rows.length} size={10} onChange={setPage} label="proxies"/>
<p className={ops.panelFoot}>{t("CPU and memory show the latest reported sample; pressure starts at 80%, critical at 90%.")} {t(taskLimit.detail)} {t("Component comparison uses the connected server build, not the latest published release.")}</p>
</FilterWorkspace></Panel>
    <footer className={ops.footer}><span><span className={ops.dot}/>{t("Snapshot")} {date(data.fetchedAt)} · {data.sourceName} · {t("Server")} {data.serverVersion || t("build not reported")}</span><Link className={ops.textLink} href="/vbm/dashboard">{t("Microsoft 365 dashboard")}<ArrowUpRight size={12}/></Link></footer>
  </div>
}
