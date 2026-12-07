'use client'
// Open Backup UI v1.4.0

import { useVbmPresentation } from '@/components/vbm-jobs/presentation'

import { Trans } from '@/components/providers/i18n-provider'
import { FilterSelect } from '@/components/operations/filter-facet'
import { FilterFields } from '@/components/operations/filter-fields'
import { activeGridFilters } from '@/lib/operations/grid-filters'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { SortableGrid } from '@/components/ui/sortable-grid'
import { useCallback,useState } from 'react'

import { Empty,Loading,Notice,Pager,Panel,SearchBox,useEvidence } from '@/components/investigation/shared'
import ops from '@/components/operations/operations.module.css'
import styles from '@/components/protected-data/protected-data-operations.module.css'
import { Button } from '@/components/ui/button'
import { Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle } from '@/components/ui/dialog'
import shared from '@/components/vbm-dashboard/vbm-dashboard.module.css'
import { Export,MultiFilter } from '@/components/vbm-jobs/shared'
import { veeamApi } from '@/lib/api/veeam-client'
import { time,validId } from '@/lib/investigation/model'
import { cn } from '@/lib/utils'
import { content,contentTypes,copyKind,filterPoints,name,objectType,opaqueId,pointKey,pointState,type Point } from '@/lib/vbm-protected/model'
import { ArrowLeft,ArrowUpRight,CalendarDays,Cloud,Globe,Grid2X2,Mail,RefreshCw,Users } from 'lucide-react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Calendar } from './calendar'
import { Badge,Fact,ObjectFacts } from './shared'
import recoveryStyles from './recovery-entry.module.css'
const initial={query:'',content:[] as string[],repository:'all',kind:'all',state:'all'}
export function RestorePoints() {
  const {t}=useVbmPresentation()

  const params=useSearchParams(),type=params.get('type') || '',id=params.get('id') || '',label=params.get('name') || t('Protected object')
  if(!objectType.safeParse(type).success || !opaqueId.safeParse(id).success)return <div className={ops.console}><Link className={ops.backLink} href="/vbm/protected-items"><Trans>{"Back to Protected objects"}</Trans></Link><Notice><Trans>{"A valid object type and ID are required."}</Trans></Notice></div>
  const point=params.get('point') || '',at=params.get('at') || '',organizationId=params.get('organizationId') || '',repositoryId=params.get('repositoryId') || ''
  return <Investigation key={JSON.stringify([type,id,point,at,organizationId,repositoryId])} type={type} id={id} label={label} point={point} at={at} organizationId={organizationId} repositoryId={repositoryId}/>
}
function Investigation({type,id,label,point,at,organizationId,repositoryId}:Record<'type'|'id'|'label'|'point'|'at'|'organizationId'|'repositoryId',string>) {
  const {t,formatNumber,date,localLabel,localLookup,localCount,diagnostic}=useVbmPresentation()



  const [revision,setRevision]=useState(0),[filters,setFilters]=useState(initial),[view,setView]=useState('grid'),[page,setPage]=useState(0),[chosen,setSelected]=useState<Point|null>()
  const load=useCallback((signal:AbortSignal)=>veeamApi.getVBMProtectedDetail(type,id,signal,point ? {point,at,organizationId,repositoryId}:undefined,revision>0),[type,id,point,at,organizationId,repositoryId,revision]),{data,error,loading}=useEvidence(load,revision),refresh=()=>setRevision(value=>value+1)
  const selected=chosen===undefined ? data?.focusedPoint:chosen
  const update=(patch:Partial<typeof initial>)=>{setFilters(old=>({...old,...patch}));setPage(0)}
  if(!data)return <div className={ops.console}><Link className={ops.backLink} href="/vbm/protected-items"><Trans>{"Back to Protected objects"}</Trans></Link><h1>{label}</h1><Button variant="outline" onClick={refresh} disabled={loading}><Trans>{"Refresh"}</Trans></Button>{error ? <Notice error>{diagnostic(error)}</Notice>:<Loading><Trans>{"Loading restore-point history…"}</Trans></Loading>}</div>
  const rows=filterPoints(data,filters).sort((a,b)=>{const at=time(a.backupTime),bt=time(b.backupTime);return at===null ? bt===null ? 0:1:bt===null ? -1:(at-bt)*-1}),current=Math.min(page,Math.max(0,Math.ceil(rows.length/15)-1))
  return <div className={ops.console}><Link className={ops.backLink} href="/vbm/protected-items"><ArrowLeft size={13}/><Trans>{"Protected Objects"}</Trans></Link><header className={ops.header}><div><h1>{data.object ? name(data.object):label}</h1><p className={ops.subtitle}>{t("{type} · restore-point history and backup locations",{type:localLabel(type)})}</p></div><Button variant="outline" size="sm" onClick={refresh} disabled={loading}><RefreshCw size={14} className={loading ? 'animate-spin':''}/><Trans>{"Refresh"}</Trans></Button></header>{error && <Notice error>{diagnostic(error)}  <Trans>{"Showing the previous snapshot."}</Trans></Notice>}{loading && <p className={shared.refreshing}><Trans>{"Refreshing restore-point evidence…"}</Trans></p>}{!!data.warnings.length && <Notice>{data.warnings.map(diagnostic).join(' ')}</Notice>}
    <div className={ops.metrics}><div className={ops.metric}><div className={ops.metricLabel}><Trans>{"Retained restore points"}</Trans></div><div className={ops.metricValue}>{localCount(data.summary)}</div><p>{data.summary.complete ? t("All retained history loaded"):t("Partial or unavailable history")}</p></div><div className={ops.metric}><div className={ops.metricLabel}><Trans>{"Latest confirmed backup"}</Trans></div><div className={ops.metricValue} style={{fontSize:22}}>{date(data.summary.latest)}</div><p><Trans>{"Non-deleted points with a valid backup time"}</Trans></p></div><div className={ops.metric}><div className={ops.metricLabel}><Trans>{"Backup copies / archives"}</Trans></div><div className={ops.metricValue}>{formatNumber(data.summary.copies)} / {formatNumber(data.summary.archives)}</div><p>{t("Loaded retained points · {count} repositories",{count:formatNumber(data.summary.repositories.length)})}</p></div><div className={ops.metric}><div className={ops.metricLabel}><Trans>{"Individual size"}</Trans></div><div className={ops.metricValue} style={{fontSize:22}}><Trans>{"Not reported"}</Trans></div><p><Trans>{"Object and restore-point sizes are unavailable"}</Trans></p></div></div>
    <Panel title={t("Restore-point history")} subtitle={t("All existing records are retained, including deleted points and unknown states. Select a point for recovery details.")} action={<div className={styles.toggle}><button aria-pressed={view==='grid'} className={view==='grid' ? styles.selected:''} onClick={()=>setView('grid')}><Grid2X2 size={14}/><Trans>{"Grid"}</Trans></button><button aria-pressed={view==='calendar'} className={view==='calendar' ? styles.selected:''} onClick={()=>setView('calendar')}><CalendarDays size={14}/><Trans>{"Calendar"}</Trans></button></div>}>
      <FilterWorkspace label={t("Restore-point history filters")} activeCount={activeGridFilters(filters)} search={<><SearchBox label={t("Search restore points, jobs or repositories")} value={filters.query} onChange={query=>update({query})}/></>} onClear={()=>{setFilters(initial);setPage(0)}} filters={<FilterFields><MultiFilter label={t("Content type")} options={contentTypes.map(kind=>({id:kind,name:kind}))} selected={filters.content} onChange={content=>update({content})}/>
<FilterSelect label={t("Repository")} value={filters.repository} onValueChange={event=>update({repository:event})}><option value="all"><Trans>{"All repositories"}</Trans></option>{[...new Set(data.points.data.flatMap(point=>point.repositoryId ? [point.repositoryId]:[]))].map(id=><option key={id} value={id}>{localLookup(data.repositories.data,id)}</option>)}</FilterSelect>
<FilterSelect label={t("Copy type")} value={filters.kind} onValueChange={event=>update({kind:event})}><option value="all"><Trans>{"All copies"}</Trans></option>{['Primary','Copy','Archive','Not reported'].map(kind=><option key={kind} value={kind}>{localLabel(kind)}</option>)}</FilterSelect>
<FilterSelect label={t("State")} value={filters.state} onValueChange={event=>update({state:event})}><option value="all"><Trans>{"All states"}</Trans></option>{['Retained','Deleted','Unknown'].map(state=><option key={state} value={state}>{localLabel(state)}</option>)}</FilterSelect></FilterFields>} actions={<><Export rows={rows} name="microsoft365-restore-points"/></>}>
{!data.points.available ? <Empty><Trans>{"Restore-point history is unavailable. Refresh to retry."}</Trans></Empty>:view==='calendar' ? <Calendar rows={rows} data={data} onSelect={setSelected}/>:<>{rows.length ? <div className={ops.tableScroll} role="region" aria-label={t("Microsoft 365 restore points")} tabIndex={0}><SortableGrid rows={rows} columns={[{id:'backup',value:r=>r.backupTime,kind:'date'},{id:'content',value:r=>content(r).join(", ")},{id:'organization',value:r=>localLookup(data.organizations.data,r.organizationId)},{id:'repository',value:r=>localLookup(data.repositories.data,r.repositoryId)},{id:'job',value:r=>localLookup(data.jobs.data,r.jobId)},{id:'type',value:r=>copyKind(r)},{id:'immutable',value:r=>r.immutabilityExpiresOn,kind:'date'}]} onSortChange={()=>setPage(0)}>{(rows)=>(<table className={cn(ops.table,styles.table)}><thead><tr><th><Trans>{"Backup time"}</Trans></th><th><Trans>{"Content type"}</Trans></th><th><Trans>{"Organization"}</Trans></th><th><Trans>{"Repository"}</Trans></th><th><Trans>{"Job"}</Trans></th><th><Trans>{"Type / state"}</Trans></th><th><Trans>{"Immutability expires"}</Trans></th><th><Trans>{"Investigate"}</Trans></th></tr></thead><tbody>{rows.slice(current*15,current*15+15).map(point=><tr key={pointKey(point)}><td>{date(point.backupTime)}</td><td>{content(point).join(' · ') || t("Not reported")}</td><td>{localLookup(data.organizations.data,point.organizationId)}</td><td>{localLookup(data.repositories.data,point.repositoryId)}</td><td>{validId(point.jobId || '') ? <Link className={ops.jobName} href={`/vbm/jobs/${encodeURIComponent(point.jobId!)}/sessions`}>{localLookup(data.jobs.data,point.jobId)}</Link>:localLookup(data.jobs.data,point.jobId)}</td><td>{localLabel(copyKind(point))}<p className={styles.sub}><Badge value={pointState(point)}/></p></td><td>{date(point.immutabilityExpiresOn)}</td><td><Button variant="outline" size="sm" onClick={()=>setSelected(point)}><Trans>{"Details"}</Trans></Button></td></tr>)}</tbody></table>)}</SortableGrid></div>:<Empty><Trans>{"No restore points match these filters."}</Trans></Empty>}<Pager page={current} count={rows.length} size={15} onChange={setPage} label={t("restore points")}/></>}
<p className={ops.panelFoot}>{t("{matching} matching / {loaded} loaded records · {deleted} deleted · {unknown} unknown deletion states · {invalid} invalid or future retained timestamps. A listed point is backup evidence, not a completed restore validation.",{matching:formatNumber(rows.length),loaded:formatNumber(data.points.data.length),deleted:formatNumber(data.summary.deleted),unknown:formatNumber(data.summary.unknownDeletion),invalid:formatNumber(data.summary.invalidDates)})}</p>
</FilterWorkspace></Panel>
    {point && data.focusedPoint===null && <Notice>{t('The selected restore point could not be confirmed for this workload.')}</Notice>}
    {data.object && <details className={ops.warnings} style={{marginTop:20}}><summary><Trans>{"Object details and protected components"}</Trans></summary><ObjectFacts object={data.object}/></details>}
    <Dialog open={!!selected} onOpenChange={open=>{if(!open)setSelected(null)}}><DialogContent className={shared.dialog}>{selected && <><DialogHeader><DialogTitle><Trans>{"Restore-point details"}</Trans></DialogTitle><DialogDescription><time dateTime={selected.backupTime ?? undefined} title={selected.backupTime ?? undefined}>{date(selected.backupTime)}</time> · {localLabel(copyKind(selected))}</DialogDescription></DialogHeader><dl className={shared.facts}><Fact label={t("State")}><Badge value={pointState(selected)}/></Fact><Fact label={t("Content")}>{content(selected).join(' · ') || t("Not reported")}</Fact><Fact label={t("Organization")}>{localLookup(data.organizations.data,selected.organizationId)}</Fact><Fact label={t("Repository")}>{localLookup(data.repositories.data,selected.repositoryId)}</Fact><Fact label={t("Job")}>{localLookup(data.jobs.data,selected.jobId)}</Fact><Fact label={t("Retrieved")}>{selected.isRetrieved===true ? t("Yes"):selected.isRetrieved===false ? t("No"):t("Not reported")}</Fact><Fact label={t("Immutability expires")}>{date(selected.immutabilityExpiresOn)}</Fact><Fact label={t("Size")}><Trans>{"Not reported"}</Trans></Fact><Fact label={t("Restore-point ID")}>{selected.id}</Fact><Fact label={t("Retrieval ID")}>{selected.retrievalId || t("Not reported")}</Fact><Fact label={t("Version tags")}>{t("Record: {record} · Objects: {objects}",{record:selected.eTag ?? t("Not reported"),objects:selected.objectsEtag ?? t("Not reported")})}</Fact></dl><RecoveryOptions point={selected} type={type} id={id} hasObject={!!data.object}/>{validId(selected.jobId || '') && <Button asChild variant="outline"><Link href={`/vbm/jobs/${encodeURIComponent(selected.jobId!)}/sessions`}><Trans>{"Investigate job"}</Trans><ArrowUpRight size={14}/></Link></Button>}</>}</DialogContent></Dialog>
    <footer className={ops.footer}><span><Trans>{"Snapshot"}</Trans> {date(data.fetchedAt)} · {data.sourceName}</span><span><Trans>{"Times shown in your local time zone"}</Trans></span></footer>
  </div>
}

function RecoveryOptions({point,type,id,hasObject}:{point:Point;type:string;id:string;hasObject:boolean}) {
  const {t}=useVbmPresentation()
  const backupTime=time(point.backupTime)
  const workloads=content(point)
  if(!hasObject || point.isDeleted!==false || backupTime===null || backupTime>Date.now() || !workloads.length)return null
  const icons={Exchange:Mail,OneDrive:Cloud,SharePoint:Globe,Teams:Users}
  return <section className={recoveryStyles.recovery} aria-label={t('Recover from this point')}>
    <h3>{t('Recover from this point')}</h3>
    <div className={recoveryStyles.actions}>{workloads.map(workload=>{
      const Icon=icons[workload]
      const query=new URLSearchParams({type,objectId:id,pointId:point.id,workload})
      return <Button asChild key={workload} size="sm" variant="outline"><Link href={`/vbm/recovery-center?${query}`}><Icon size={15}/>{workload}<ArrowUpRight size={13}/></Link></Button>
    })}</div>
  </section>
}
