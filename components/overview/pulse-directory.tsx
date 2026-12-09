'use client'
// Open Backup UI v1.5.0
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowUpRight, RefreshCw } from 'lucide-react'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { FilterSelect } from '@/components/operations/filter-facet'
import { FilterFields } from '@/components/operations/filter-fields'
import { Empty, Pager, Panel, SearchBox } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { Button } from '@/components/ui/button'
import { SortableGrid } from '@/components/ui/sortable-grid'
import { useI18n } from '@/components/providers/i18n-provider'
import { useProtectionHistory } from '@/hooks/use-protection-history'
import { parseHistoryQuery, type HistoryRow } from '@/lib/overview/history'
import { activitySourceLabel, delayDuration, filterPulseWorkloads, outcomeLabels, relativeProtection, searchText, sourceLabel, statusLabels, vbrDirectoryLabel, workloadsByPoint } from '@/lib/overview/directory'
import { veeamApi } from '@/lib/api/veeam-client'
import { pulseHasIaas, vbrScopeLabel } from '@/lib/overview/inventory'
import type { PulseWorkload } from '@/lib/overview/workloads'
import type { SortColumn } from '@/lib/grid-sort'
import { usePulseWorkloads, type PulseSources } from './use-pulse-workloads'
import { usePulseQuery } from './pulse-query'
import { PulseFacetSelects } from './pulse-filter-bar'
import { PulseHistoryDayTotals } from './pulse-activity-grid'
import { historyPeriods, matchesPulseCategory, pulseActivityCategories, pulseSectionForCategory, pulseBackHref, pulseDataPlatforms, pulseHref, readPulseFilters } from '@/lib/overview/pulse-filters'
import styles from './pulse-detail.module.css'
import ops from '@/components/operations/operations.module.css'

type Option = [string,string]
type Column<T> = SortColumn<T> & {label:string; cell:(row:T)=>ReactNode}
const pageSize = 20
const statusTone = {overdue:ops.danger,'awaiting-first':ops.warning,current:ops.success,unknown:ops.neutral}
const resultTone = {success:ops.success,warning:ops.warning,failed:ops.danger,other:ops.neutral}
const columnsOf = <T,>(columns: Column<T>[]) => columns
const unique = (items: string[]) => [...new Set(items)].sort((a,b) => a.localeCompare(b))

function Field({label,value,options,change}: {label:string; value:string; options:Option[]; change:(value:string)=>void}) {
  const {t} = useI18n()
  const all:Option[] = [['',t('All')], ...options]
  if (value && !all.some(([id]) => id === value)) all.push([value,value])
  return <FilterSelect label={label} value={value} onValueChange={change}>{all.map(([id,name]) => <option key={id} value={id}>{name}</option>)}</FilterSelect>
}

function DateCell({value,now}: {value:string|null|undefined; now:number}) {
  const {locale,t,formatDate} = useI18n()
  if (!value || !Number.isFinite(Date.parse(value))) return <span className={styles.sub}>{t('Not reported')}</span>
  return <time dateTime={value} title={formatDate(value,{dateStyle:'full',timeStyle:'long'})}>{relativeProtection(value,now,locale)}</time>
}

function DetailArrow({href,name}: {href?:string|null;name:string}) {
  const {t} = useI18n()
  if (!href) return <span className={styles.sub} title={t('Object link unavailable')} aria-label={t('Object link unavailable')}>—</span>
  const label = t('Open protected object {name}',{name})
  return <Link href={href} prefetch={false} title={label} aria-label={label}><ArrowUpRight size={16}/></Link>
}

function DirectoryGrid<T>({title,panelTitle,columns,rows,rowKey,filters,count,search,changeSearch,clear,loading,loadingLabels=[],refreshing,available,warnings,refresh,queryKey,backHref='/overview',unavailableLabel='Source unavailable',children}:{
  title:string; panelTitle:string; columns:Column<T>[]; rows:T[]; rowKey:(row:T)=>string; filters:ReactNode; count:number
  search:string; changeSearch:(value:string)=>void; clear:()=>void; loading:boolean; refreshing:boolean; available:boolean; warnings:string[]; refresh:()=>void; queryKey:string; backHref?:string; unavailableLabel?:string
  loadingLabels?: string[]; children?: ReactNode
}) {
  const {t,formatNumber} = useI18n()
  const loadingLabel = [t('Loading records…'), ...loadingLabels].join(' · ')
  const [position,setPosition] = useState({queryKey, page:0})
  const current = Math.min(position.queryKey === queryKey ? position.page : 0, Math.max(0,Math.ceil(rows.length / pageSize) - 1))
  const setPage = (page:number) => setPosition({queryKey,page})
  return <main className={ops.console}>
    <Link className={styles.back} href={backHref} prefetch={false}><ArrowLeft size={14}/>{t('Protection Pulse')}</Link>
    <header className={ops.header}><h1>{t(title)}</h1><Button size="sm" variant="outline" disabled={refreshing} onClick={refresh}><RefreshCw size={14} className={refreshing ? 'animate-spin' : ''}/>{t('Refresh')}</Button></header>
    {!!warnings.length && <details className={styles.details}><summary>{t('Data coverage notes')} ({formatNumber(warnings.length)})</summary><ul>{warnings.map(message=><li key={message}>{t(message)}</li>)}</ul></details>}
    <Panel title={panelTitle} action={<span className={ops.smallTag} aria-live="polite">{loading ? loadingLabel : available ? t('{count} matching',{count:formatNumber(rows.length)}) : t('Unavailable')}</span>}>
      <FilterWorkspace label="Filters" filters={<FilterFields>{filters}</FilterFields>} activeCount={count} onClear={clear}
        search={<SearchBox label="Search records" value={search} onChange={changeSearch}/>}>
        {loading && !rows.length ? <div className={ops.empty}><DataLoading compact status={loadingLabel}/></div> : !available ? <Empty>{t(unavailableLabel)}</Empty> : <>
          <div className={ops.tableScroll}><SortableGrid rows={rows} columns={columns} onSortChange={()=>setPage(0)}>{sorted=><table className={ops.table + ' ' + styles.table}>
            <thead><tr>{columns.map(column=><th key={column.id}>{t(column.label)}</th>)}</tr></thead>
            <tbody>{sorted.slice(current * pageSize,(current + 1) * pageSize).map(row=><tr key={rowKey(row)}>{columns.map(column=><td key={column.id}>{column.cell(row)}</td>)}</tr>)}</tbody>
          </table>}</SortableGrid></div>
          {!rows.length && <Empty>{warnings.length ? t('No matching records in the available data.') : t('No matching records')}</Empty>}
          <Pager page={current} count={rows.length} size={pageSize} onChange={setPage} label={panelTitle}/>
        </>}
      </FilterWorkspace>
    </Panel>
    {children}
  </main>
}

// Header-authenticated sources may only resolve their inventory after hydration.
function useIaasCapability(source:string|null, initial?:boolean) {
  const [observed,setObserved] = useState<boolean>()
  useEffect(()=>{
    if (!source || initial !== undefined) return
    const controller = new AbortController()
    veeamApi.getPulseSummaryPart('vbr','inventory','jobs',14,controller.signal).then(part=>{
      if (!controller.signal.aborted) setObserved(pulseHasIaas(part.value))
    }).catch(()=>{ /* The directories remain usable when registration cannot be checked. */ })
    return ()=>controller.abort()
  },[source,initial])
  return initial ?? observed
}

export function PulseWorkloadDirectory({sources,initialHasIaas}: {sources:PulseSources;initialHasIaas?:boolean}) {
  const {t,locale,formatDate} = useI18n(), {query,update} = usePulseQuery()
  const [revision,setRevision] = useState(0)
  const configured = (['vbr','vbm'] as const).filter(key=>sources[key])
  const hasIaas = useIaasCapability(sources.vbr,initialHasIaas)
  const filters = readPulseFilters(query,configured,hasIaas)
  const dataPlatforms = pulseDataPlatforms(filters)
  const category = !filters.allCategories && filters.categories.length === 1 ? filters.categories[0] : ''
  const subtype = query.get('subtype')
  const status = query.get('status') || '', coverage = query.get('coverage') || '', type = query.get('type') || '', search = query.get('q') || ''
  const protectedCategory = coverage === 'protected' && !status ? category : undefined
  const directory = usePulseWorkloads({vbr:dataPlatforms.includes('vbr') ? sources.vbr : null,
    vbm:dataPlatforms.includes('vbm') ? sources.vbm : null},revision,protectedCategory,vbrDirectoryLabel(filters))
  const loaded = directory.rows
  const rows = filterPulseWorkloads(loaded,query,t)
  const related = loaded.filter(row=>matchesPulseCategory(filters,row.platform,row.category))
  const sublabel = (id:string) => related.find(row=>row.subtype === id)?.subtypeLabel || category && vbrScopeLabel(category,id) || id || t('Organization not reported')
  const now = Date.now()
  const pendingDetail = (row:PulseWorkload) => directory.enrichingVbr && row.platform === 'vbr'
  const missingDetail = (row:PulseWorkload) => t(pendingDetail(row) ? 'Loading…' : 'Not reported')
  const columns = columnsOf<PulseWorkload>([
    {id:'name',label:'Workload name',value:r=>r.name,cell:r=><strong>{r.name}</strong>},
    {id:'type',label:'Type',value:r=>r.type,cell:r=>t(r.type)},
    {id:'source',label:'Platform',value:r=>t(sourceLabel(r.platform,r.category)),cell:r=>t(sourceLabel(r.platform,r.category))},
    {id:'last',label:'Last protection',kind:'date',value:r=>r.lastProtection,cell:r=>r.lastProtection ? <DateCell value={r.lastProtection} now={now}/> : r.status === 'awaiting-first' ? t('No restore points') : missingDetail(r)},
    {id:'status',label:'Recovery point status',value:r=>statusLabels[r.status],cell:r=>pendingDetail(r) && r.status === 'unknown' ? missingDetail(r) : <span className={ops.badge + ' ' + statusTone[r.status]}
      title={r.status === 'awaiting-first' ? t('Awaiting first backup means a workload is assigned to a job and has no known retained backup. The source does not report when it was added.') : undefined}>{t(statusLabels[r.status])}</span>},
    {id:'due',label:'Time overdue',kind:'number',value:r=>r.dueAt && r.status!=='current' ? now-Date.parse(r.dueAt) : null,cell:r=>{
      if (r.status === 'current') return '—'
      if (!r.dueAt) return <span className={styles.sub}>{missingDetail(r)}</span>
      const duration = delayDuration(now-Date.parse(r.dueAt),locale)
      return <time dateTime={r.dueAt} title={formatDate(r.dueAt,{dateStyle:'full',timeStyle:'long'})}>{r.minimumLateness ? t('At least {duration}',{duration}) : duration}</time>
    }},
    {id:'job',label:'Protecting job',value:r=>r.jobs.map(job=>job.name).join(', ') || r.lastBackupJob?.name,cell:r=><div className={styles.links}>
      {r.jobs.map(job=><Link key={job.id} className={styles.link} href={job.href} prefetch={false}>{job.name}<ArrowUpRight size={12}/></Link>)}
      {r.lastBackupJob && !r.jobs.some(job=>job.id === r.lastBackupJob?.id) && <div>
        <div className={styles.sub}>{t('Last backup job')}</div>
        <Link className={styles.link} href={r.lastBackupJob.href} prefetch={false}>{r.lastBackupJob.name}<ArrowUpRight size={12}/></Link>
      </div>}
      {!r.jobs.length && !r.lastBackupJob && missingDetail(r)}
    </div>},
    {id:'object',label:'Object',value:r=>r.objectHref ? r.name : null,cell:r=><DetailArrow href={r.objectHref} name={r.name}/>},
  ])
  const count = [status,coverage,type,search].filter(Boolean).length + Number(!filters.allPlatforms) + Number(!filters.allCategories) + Number(subtype !== null)
  return <DirectoryGrid title={status === 'missed' || status === 'overdue' || status === 'awaiting-first' ? 'Missed recovery points' : 'Workloads'}
    backHref={pulseBackHref(query,configured)} panelTitle="Workload inventory" columns={columns} rows={rows} rowKey={r=>r.key} queryKey={query.toString()} search={search} changeSearch={q=>update({q:q || null})}
    count={count} clear={()=>update({},true)} loading={directory.loading} loadingLabels={directory.loadingLabels} refreshing={directory.refreshing} available={directory.available} warnings={directory.warnings} refresh={()=>setRevision(value=>value+1)}
    filters={<>
      <PulseFacetSelects filters={filters} configured={configured} hasIaas={hasIaas} onChange={update}/>
      <Field label="Recovery point status" value={status} options={[['missed',t('Missed recovery points')],...Object.entries(statusLabels).map(([id,label]):Option=>[id,t(label)])]} change={value=>update({status:value || null})}/>
      <Field label="Backup coverage" value={coverage} options={[[ 'protected',t('Protected workloads') ]]} change={value=>update({coverage:value || null})}/>
      {(category || subtype !== null) && <Field label={category.startsWith('vbm-') ? 'Organization' : 'Subtype'} value={subtype === '' ? '__unassigned' : subtype || ''}
        options={unique(related.map(r=>r.subtype)).map(id=>[id || '__unassigned',sublabel(id)])} change={value=>update({subtype:value === '__unassigned' ? '' : value || null})}/>}
      <Field label="Type" value={type} options={unique(related.map(r=>r.type)).map(id=>[id,t(id)])} change={value=>update({type:value || null})}/>
    </>}/>
}

export function PulseHistoryDirectory({sources,initialHasIaas}: {sources:PulseSources;initialHasIaas?:boolean}) {
  const {t,formatDate} = useI18n(), {query,update} = usePulseQuery()
  const {mode,days} = parseHistoryQuery(query) || {mode:'jobs',days:14}
  const day = query.get('day') || '', outcome = query.get('outcome') || '', session = query.get('session') || ''
  const search = query.get('q') || ''
  const configured = (['vbr','vbm'] as const).filter(key=>sources[key])
  const hasIaas = useIaasCapability(sources.vbr,initialHasIaas)
  const filters = readPulseFilters(query,configured,hasIaas)
  const platforms = pulseDataPlatforms(filters).filter(key=>!session || key === 'vbr')
  const asOf = {vbr:query.get('vbrAsOf'), vbm:query.get('vbmAsOf')}
  const history = useProtectionHistory(mode,days,platforms,session || undefined,day || undefined,asOf,t)
  const [revision,setRevision] = useState(0)
  const directory = usePulseWorkloads({vbr:mode === 'objects' && platforms.includes('vbr') ? sources.vbr : null,vbm:null},revision,undefined,vbrDirectoryLabel(filters))
  const pointIndex = useMemo(()=>workloadsByPoint(directory.rows),[directory.rows])
  const match = (row:HistoryRow) => row.restorePointId ? pointIndex.get(row.restorePointId.toLowerCase()) : undefined
  const now = Date.now()
  const observations = platforms.map(source => Date.parse(asOf[source] || '')).filter(Number.isFinite)
  const calendarEnd = observations.length ? Math.max(...observations) : now
  const calendarDays = Array.from({length:days === 1 ? 2 : days}, (_,index) => new Date(calendarEnd-index*86400000).toISOString().slice(0,10))
  const typedRows = history.rows.filter(row=>matchesPulseCategory(filters,row.source,row.category))
  const typeAvailable = platforms.some(source=>{
    if (filters.allCategories && !pulseActivityCategories(filters,source).length) return true
    const available = history.sourceAvailability[source]
    return available && available !== 'unavailable' && (typedRows.some(row=>row.source === source) || !history.rows.some(row=>row.source === source && !row.category))
  })
  const rows = typedRows.filter(row=>(day ? row.startedAt.slice(0,10) === day : session || !observations.length || calendarDays.includes(row.startedAt.slice(0,10))) && (!outcome || row.outcome === outcome)
    && (!search || searchText(search,[row.name,row.recordType,match(row)?.name,row.sessionId,row.source,activitySourceLabel(row),t(activitySourceLabel(row))])))
  const columns = columnsOf<HistoryRow>([
    {id:'name',label:mode === 'objects' ? 'Workload name' : 'Job session',value:r=>r.name,cell:r=><strong>{match(r)?.name || r.name}</strong>},
    {id:'type',label:'Type',value:r=>match(r)?.type || r.recordType,cell:r=>t(match(r)?.type || r.recordType || 'Not reported')},
    {id:'source',label:'Platform',value:r=>t(activitySourceLabel(r)),cell:r=>t(activitySourceLabel(r))},
    {id:'time',label:'Started',kind:'date',value:r=>r.startedAt,cell:r=><DateCell value={r.startedAt} now={now}/>},
    ...(mode === 'objects' ? [{id:'last',label:'Last protection',kind:'date' as const,value:(r:HistoryRow)=>match(r)?.lastProtection,cell:(r:HistoryRow)=><DateCell value={match(r)?.lastProtection} now={now}/>}]:[]),
    {id:'result',label:'Outcome',value:r=>outcomeLabels[r.outcome],cell:r=><span className={ops.badge + ' ' + resultTone[r.outcome]}>{t(outcomeLabels[r.outcome])}</span>},
    {id:'details',label:'Details',value:r=>r.href ? r.name : null,cell:r=><div className={styles.links}>
      {mode === 'jobs' && r.source === 'vbr' && r.sessionId && <Link prefetch={false} className={styles.link} href={pulseHref('/overview/history',filters,{mode:'objects',days:String(days),source:hasIaas && r.category ? pulseSectionForCategory(r.source,r.category) : 'vbr',session:r.sessionId,vbrAsOf:asOf.vbr, ...(query.has('scope') ? {scope:query.get('scope')} : {})})}>{t('View workloads')}<ArrowUpRight size={12}/></Link>}
      {r.href && <Link prefetch={false} className={styles.link} href={r.href}>{t('View session')}<ArrowUpRight size={12}/></Link>}
      {r.resultMessage && <details className={styles.resultMessage}><summary>{t('Details')}</summary><p>{r.resultMessage}</p></details>}
    </div>},
    ...(mode === 'objects' ? [{id:'object',label:'Object',value:(r:HistoryRow)=>match(r)?.objectHref,cell:(r:HistoryRow)=><DetailArrow href={match(r)?.objectHref} name={r.name}/>}]:[]),
  ])
  const count = [day,outcome,session,search].filter(Boolean).length + Number(!filters.allPlatforms) + Number(!filters.allCategories) + Number(mode !== 'jobs') + Number(!session && days !== 14)
  const warnings = [...history.warnings,...directory.warnings]
  if (history.rows.some(row=>!row.category && pulseActivityCategories(filters,row.source).length)) warnings.push('Some sessions do not report a workload type. Only sessions with a matching type are shown.')
  if (mode === 'jobs' && history.rows.some(row=>row.source === 'vbm')) warnings.push('Microsoft 365 reports job outcomes and processed-object totals. Individual object outcomes are unavailable.')
  const daysLoaded = session ? unique(history.rows.map(row=>row.startedAt.slice(0,10))) : calendarDays
  const notes = [...new Set(warnings)]
  return <DirectoryGrid title="Backup history" panelTitle={mode === 'jobs' ? 'Job sessions' : 'Object tasks'} columns={columns} rows={rows} rowKey={r=>r.id}
    backHref={pulseBackHref(query,configured)}
    queryKey={query.toString()} search={search} changeSearch={q=>update({q:q || null})} count={count} clear={()=>update({},true)}
    loading={history.loading} refreshing={history.refreshing || directory.refreshing} available={history.available && typeAvailable} unavailableLabel={history.available && !typeAvailable ? 'Workload type unavailable' : 'Source unavailable'} warnings={notes} refresh={()=>{history.refresh();setRevision(value=>value+1)}} filters={<>
      <FilterSelect label="Activity measured by" value={mode} onValueChange={value=>update({mode:value,session:null})}>
        <option value="jobs">{t('Job sessions')}</option><option value="objects">{t('Object tasks')}</option>
      </FilterSelect>
      {!session && <FilterSelect label="History period" value={String(days)} onValueChange={value=>update({days:value,day:null,vbrAsOf:null,vbmAsOf:null})}>
        {historyPeriods.map(value=><option key={value} value={value}>{value === 1 ? t('Last 24 hours') : t('{count} days',{count:value})}</option>)}
      </FilterSelect>}
      <PulseFacetSelects filters={filters} configured={configured} hasIaas={hasIaas} onChange={changes=>update({...changes,session:null})}/>
      <Field label="Outcome" value={outcome} options={Object.entries(outcomeLabels).map(([id,name])=>[id,t(name)])} change={value=>update({outcome:value || null})}/>
      <Field label="Day (UTC)" value={day} options={unique([...daysLoaded,...(day ? [day] : [])]).reverse().map(id=>[id,/^\d{4}-\d{2}-\d{2}$/.test(id) && Number.isFinite(Date.parse(id)) ? formatDate(id,{dateStyle:'medium',timeZone:'UTC'}) : id])} change={value=>update({day:value || null})}/>
      {session && <Field label="Parent session" value={session} options={[[session,session]]} change={value=>update({session:value || null})}/>}
    </>}>
      {!session && !day && <PulseHistoryDayTotals rows={rows} mode={mode} complete={history.complete} available={history.available && typeAvailable}
        href={point => pulseHref('/overview/history',filters,{mode,days:String(days),day:point.day,outcome:point.outcome ?? (outcome || null),
          vbrAsOf:asOf.vbr,vbmAsOf:asOf.vbm,q:search || null,scope:query.get('scope')})}/>}
    </DirectoryGrid>
}
