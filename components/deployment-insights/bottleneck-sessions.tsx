'use client'
// Open Backup UI v1.5.0

import { useId, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SortableGrid } from '@/components/ui/sortable-grid'
import { Empty, Loading, Pager, Panel, SearchBox, Status, useInvestigationPresentation } from '@/components/investigation/shared'
import { FilterFields, GridViewMenu } from '@/components/operations/filter-fields'
import { FilterSelect } from '@/components/operations/filter-facet'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { usePulseQuery } from '@/components/overview/pulse-query'
import { bottleneckJobs, deploymentLensUrl, deploymentParentHref, type BottleneckJob } from '@/lib/deployment-insights/bottlenecks'
import { deploymentScope } from '@/lib/deployment-insights/scope'
import type { ActualRun, BottleneckStage, DeploymentPath } from '@/lib/deployment-insights/model'
import type { ScopedDeploymentInsights } from '@/lib/deployment-insights/scoped-model'
import { useDeploymentEvidence } from './use-deployment-evidence'
import { pathStages, workloadName } from './workload-path'
import ops from '@/components/operations/operations.module.css'
import styles from './bottleneck-sessions.module.css'

const stageOptions:BottleneckStage[] = ['Source','Proxy','Network','Target']
function stageName(stage:BottleneckStage, path:DeploymentPath|undefined, t:(text:string)=>string) {
  return (path && pathStages(path,t).find(item=>item.stage===stage)?.label) || t(stage)
}

function SessionLink({run,sourceKey}:{run:ActualRun;sourceKey:string}) {
  const {t,date} = useInvestigationPresentation()
  return <Link prefetch={false} className={styles.link} href={'/vbr/sessions/'+encodeURIComponent(run.sessionId)+'?'+new URLSearchParams({sourceKey})}
    aria-label={[t('View session'),run.jobName,date(run.start),run.sessionId].join(' · ')}>
    <time dateTime={run.start}>{date(run.start)}</time><ArrowUpRight size={14} aria-hidden="true"/>
  </Link>
}

function TransferCell({run}:{run:ActualRun}) {
  const {t,formatNumber} = useInvestigationPresentation()
  const evidence=run.performance
  if (!evidence?.transfers.length) return <span className={styles.secondary}>{t('No transfer observed')}</span>
  return <div className={styles.transfers}>
    {evidence.transfers.map(({proxy,mode})=><span key={JSON.stringify([proxy,mode])}>
      <span>{proxy || t('Not reported')}</span>{mode && <b>{mode}</b>}
    </span>)}
    <small>{t('{count} task logs inspected',{count:formatNumber(evidence.inspected)})}</small>
  </div>
}

function SessionsTable({runs,sourceKey,page,setPage,size,vmware}:{runs:ActualRun[];sourceKey:string;page:number;setPage:(page:number)=>void;size:number;vmware:boolean}) {
  const { t, duration, label, formatNumber }=useInvestigationPresentation()
  return <div className={ops.tableScroll}><SortableGrid rows={runs} onSortChange={()=>setPage(0)} columns={[
    {id:'job',value:run=>run.jobName},{id:'started',kind:'date',value:run=>run.start},
    ...(vmware ? [
      {id:'proxy',value:(run:ActualRun)=>run.performance?.transfers.map(x=>[x.proxy,x.mode].join(' ')).join(', ')},
      {id:'rate',kind:'number' as const,value:(run:ActualRun)=>run.performance?.rate},
    ] : []),
    {id:'duration',kind:'number',value:run=>run.end ? Date.parse(run.end)-Date.parse(run.start) : null},{id:'result',value:run=>label(run.result)},
  ]}>{sorted=><table className={ops.table}><thead><tr>
    <th>{t('Job name')}</th><th>{t('Started')}</th>{vmware && <><th>{t('Observed proxy and transport')}</th><th>{t('Processing speed')}</th></>}
    <th>{t('Duration')}</th><th>{t('Result')}</th>
  </tr></thead><tbody>{sorted.slice(page*size,(page+1)*size).map(run=><tr key={run.sessionId}>
    <td>{run.jobName}</td><td><SessionLink run={run} sourceKey={sourceKey}/></td>
    {vmware && <><td><TransferCell run={run}/></td><td>{run.performance?.rate == null ? t('Not reported') :
      formatNumber(run.performance.rate/1_000_000,{maximumSignificantDigits:5})+' MB/s'}</td></>}
    <td>{duration({creationTime:run.start,endTime:run.end ?? undefined})}</td><td><Status value={run.result || 'Not reported'}/></td>
  </tr>)}</tbody></table>}</SortableGrid></div>
}

function JobRow({job,sourceKey}:{job:BottleneckJob;sourceKey:string}) {
  const { t, formatNumber, duration } = useInvestigationPresentation()
  const [expanded,setExpanded] = useState(false), [page,setPage] = useState(0)
  const id = useId(), size = 5, current = Math.min(page,Math.ceil(job.runs.length/size)-1)
  const latest = job.runs[0], ToggleIcon = expanded ? ChevronDown : ChevronRight
  return <>
    <tr>
      <td><button type="button" className={styles.job} aria-controls={expanded ? id : undefined} aria-expanded={expanded}
        onClick={()=>setExpanded(!expanded)}><ToggleIcon size={15} aria-hidden="true"/>{job.name}</button></td>
      <td>{workloadName(job.path,t)}</td><td>{formatNumber(job.runs.length)}</td>
      <td><Status value={latest.result || 'Not reported'}/></td><td><SessionLink run={latest} sourceKey={sourceKey}/></td>
    </tr>
    {expanded && <tr><td colSpan={5} className={styles.detail} id={id}>
      <table className={ops.table} aria-label={job.name + ' · ' + t('Sessions')}><thead><tr>
        <th scope="col">{t('Started')}</th><th scope="col">{t('Duration')}</th><th scope="col">{t('Bottleneck')}</th><th scope="col">{t('Result')}</th>
      </tr></thead><tbody>{job.runs.slice(current*size,(current+1)*size).map(run=><tr key={run.sessionId}>
        <td><SessionLink run={run} sourceKey={sourceKey}/></td><td>{duration({creationTime:run.start,endTime:run.end ?? undefined})}</td>
        <td>{run.stage && stageName(run.stage,run.path,t)}</td><td><Status value={run.result || 'Not reported'}/></td>
      </tr>)}</tbody></table>
      {job.runs.length>size && <Pager page={current} size={size} count={job.runs.length} onChange={setPage} label="Sessions"/>}
    </td></tr>}
  </>
}

function JobsGrid({model,sourceKey}:{model:ScopedDeploymentInsights;sourceKey:string}) {
  const {query,update} = usePulseQuery()
  const {t,formatNumber,label} = useInvestigationPresentation()
  const scope=deploymentScope(query)
  const stage = query.get('stage') || '', workload = scope.workload || '', job = scope.job || ''
  const status = query.get('status') || '', term = query.get('q') || ''
  const rows = useMemo(()=>bottleneckJobs(model.calendar.actual,{stage,workload,job,status,query:term}),
    [model,stage,workload,job,status,term])
  const path=scope.workload ?? model.selectionJobs.find(item=>item.id===job)?.path
  const view = query.get('view') ?? (stage==='Proxy' && path==='vmware' ? 'sessions' : 'jobs')
  const bySession = view==='sessions'
  const runs = useMemo(()=>rows.flatMap(group=>group.runs).sort((a,b)=>b.start.localeCompare(a.start) || a.sessionId.localeCompare(b.sessionId)),[rows])
  const statuses = useMemo(()=>[...new Set(model.calendar.actual.filter(run=>run.stage && (!workload || run.path===workload) &&
    (!job || run.jobId===job) && (!stage || run.stage===stage)).map(run=>run.result || 'Not reported'))].sort(),[model,stage,workload,job])
  const total=bySession ? runs.length : rows.length
  const size = 10, [page,setPage] = useState(0), current = Math.min(page,Math.max(0,Math.ceil(total/size)-1))
  function filter(changes:Record<string,string|null>) { setPage(0); update(changes) }
  const active = [stage,workload,job,status,term].filter(Boolean).length + Number(scope.days!==7)
  const showTransfer=workload==='vmware' || (rows.length>0 && rows.every(row=>row.path==='vmware'))
  return <Panel title={bySession ? 'Sessions' : 'Jobs'} subtitle={bySession && showTransfer ? 'Proxy and transport come from workload logs. Processing speed is reported for the whole session.' : undefined}
    action={<span className={ops.smallTag} aria-live="polite">{t('Sessions')} · {formatNumber(runs.length)}</span>}>
    <FilterWorkspace label="Filters" activeCount={active} onClear={()=>filter({stage:null,workload:null,job:null,status:null,q:null,days:null})}
      search={<SearchBox label="Search records" value={term} onChange={v=>filter({q:v || null})}/>}
      actions={<GridViewMenu><select aria-label={t('Grid view')} value={bySession ? 'sessions' : 'jobs'} onChange={e=>filter({view:e.target.value})}>
        <option value="sessions">{t('Sessions')}</option><option value="jobs">{t('Jobs')}</option>
      </select></GridViewMenu>}
      filters={<FilterFields>
        <FilterSelect label="Time window" value={String(scope.days)} onValueChange={v=>filter({days:v==='7'?null:v,status:null})}>
          <option value="1">{t('24 hours')}</option><option value="3">{t('{count} days',{count:formatNumber(3)})}</option><option value="7">{t('7 days')}</option>
        </FilterSelect>
        <FilterSelect label="Workload type" value={workload} onValueChange={v=>filter({workload:v || null,job:null,status:null})}>
          <option value="">{t('All')}</option>{[...new Set(model.selectionJobs.map(item=>item.path))].map(group=><option key={group} value={group}>{workloadName(group,t)}</option>)}
        </FilterSelect>
        <FilterSelect label="Bottleneck" value={stage} onValueChange={v=>filter({stage:v || null,status:null})}>
          <option value="">{t('All')}</option>{stageOptions.map(item=><option key={item} value={item}>{stageName(item,path,t)}</option>)}
        </FilterSelect>
        <FilterSelect label="Job" value={job} onValueChange={v=>filter({job:v || null,status:null})}>
          <option value="">{t('All')}</option>{model.selectionJobs.filter(item=>!workload || item.path===workload).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
        </FilterSelect>
        <FilterSelect label="Result" value={status} onValueChange={v=>filter({status:v || null})}>
          <option value="">{t('All')}</option>{statuses.map(value=><option key={value} value={value}>{label(value)}</option>)}
        </FilterSelect>
      </FilterFields>}>
      {!rows.length ? <Empty>{t('No matching records')}</Empty> : bySession ?
        <SessionsTable runs={runs} sourceKey={sourceKey} page={current} setPage={setPage} size={size} vmware={showTransfer}/> :
        <div className={ops.tableScroll}><SortableGrid rows={rows} onSortChange={()=>setPage(0)} columns={[
        {id:'name',value:row=>row.name},{id:'workload',value:row=>workloadName(row.path,t)},
        {id:'sessions',kind:'number',value:row=>row.runs.length},{id:'result',value:row=>label(row.runs[0].result)},
        {id:'latest',kind:'date',value:row=>row.runs[0].start},
      ]}>{sorted=><table className={ops.table}><thead><tr>
        <th>{t('Job name')}</th><th>{t('Workload type')}</th><th>{t('Sessions')}</th><th>{t('Latest result')}</th><th>{t('Latest matching session')}</th>
      </tr></thead><tbody>{sorted.slice(current*size,(current+1)*size).map(row=><JobRow job={row} sourceKey={sourceKey} key={row.id}/>)}</tbody></table>}</SortableGrid></div>}
      <Pager page={current} count={total} size={size} onChange={setPage} label={bySession ? 'Sessions' : 'Jobs'}/>
    </FilterWorkspace>
  </Panel>
}

export function BottleneckSessions() {
  const {query} = usePulseQuery(), scope=deploymentScope(query)
  const {model,sourceKey,error,reading,reload} = useDeploymentEvidence({...scope,workload:null,job:null})
  const {t,date,formatNumber} = useInvestigationPresentation()
  const expected = query.get('source'), mismatch = Boolean(model && expected && expected!==sourceKey)
  const path = scope.workload ?? model?.selectionJobs.find(item=>item.id===scope.job)?.path
  const stage = stageOptions.find(item=>item===query.get('stage'))
  return <main className={ops.console}>
    <Link href={mismatch ? deploymentLensUrl : deploymentParentHref(query)} className={styles.back}><ArrowLeft size={14}/>{t('Deployment insights')}</Link>
    <header className={ops.header}><div><h1>{t('Bottleneck sessions')}</h1>
      <p>{[path && workloadName(path,t),stage && stageName(stage,path,t),scope.days===1 ? t('24 hours') : t('{count} days',{count:formatNumber(scope.days)})].filter(Boolean).join(' · ')}</p></div>
      <div className={ops.headerActions}><Button size="sm" variant="outline" disabled={reading} onClick={reload}><RefreshCw size={14}/>{t('Refresh')}</Button>
        {model && !mismatch && <span className={ops.source}>{model.sourceName} · {t('Updated {time}',{time:date(model.asOf)})}</span>}
      </div>
    </header>
    {error && <div className={ops.notice} role="alert">{error}</div>}
    {mismatch ? <div className={ops.notice} role="alert">{t('The connected VBR source changed. Reopen this workflow.')}</div>
      : model && sourceKey ? <JobsGrid model={model} sourceKey={sourceKey}/> : reading ? <Loading>{t('Loading schedules and backup sessions…')}</Loading> : null}
  </main>
}
