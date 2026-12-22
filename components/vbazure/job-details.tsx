'use client'
// Open Backup UI v1.6.0
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
import { useSearchParams } from 'next/navigation'
import { Activity, ArrowLeft, ArrowRight, ArrowUpRight, CalendarDays, CircleAlert, DatabaseBackup, History, RefreshCw, Server, Settings } from 'lucide-react'
import { Empty, Notice, Pager, Panel, SearchBox, useEvidence } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { Button } from '@/components/ui/button'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { FilterFields } from '@/components/operations/filter-fields'
import { FilterFacet } from '@/components/operations/filter-facet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { applicationRequest } from '@/lib/api/application-request'
import type { AzureJobDetail } from '@/lib/vbazure/job'
import type { JobRun } from '@/lib/vbazure/job-session'
import type { AzureSession, AzureStatus } from '@/lib/vbazure/model'
import { JobWorkspace } from './job-workspace'
import { JobScope, JobSettings } from './job-settings'
import { updateQuery } from './inventory-table'
import { AzureWarning, duration, hrefFor, labels, Protection, Status, useAzureFormats } from './presentation'
import ops from '@/components/operations/operations.module.css'
import investigation from '@/components/investigation/investigation.module.css'
import azure from './azure.module.css'
import styles from './job.module.css'

type Reply<T> = {data:T; source:{id:string;name:string}}
async function load<T>(params:URLSearchParams,signal:AbortSignal) {
  for (;;) {
    signal.throwIfAborted()
    const data = await applicationRequest<Reply<T>|{pending:true}>('/api/vbazure/jobs?'+params,{signal})
    if (!('pending' in data)) return data
    params.delete('refresh')
    await new Promise(resolve=>setTimeout(resolve,1000))
  }
}

function chooseSession(session:string) {
  updateQuery({session,object:null,attempt:null,view:null,tab:null})
}

function RunHistory({items,selected,days,asOf}:{items:AzureSession[];selected?:string;days:number;asOf:string}) {
  const { number, stamp } = useAzureFormats()
  const { t } = useI18n()
  const [needle,setNeedle] = useState('')
  const [statuses,setStatuses] = useState<string[]>([])
  const [kinds,setKinds] = useState<string[]>([])
  const [date,setDate] = useState('')
  const [page,setPage] = useState<number>()
  const matches = items.filter(item=>(!statuses.length || statuses.includes(item.status)) &&
    (!kinds.length || kinds.includes(item.kind)) && [item.id,item.at,stamp(item.at),item.type,t(item.type),...item.regions].some(
      label=>label.toLowerCase().includes(needle.trim().toLowerCase())))
  const rows = matches.filter(item=>!date || item.at.startsWith(date))
  const index = rows.findIndex(item=>item.id===selected)
  const current = Math.min(page??Math.max(0,Math.floor(index/10)),Math.max(0,Math.ceil(rows.length/10)-1))
  const count = Number(!!needle)+statuses.length+kinds.length+Number(!!date)
  const dates = Array.from({length:days},(_,i)=>new Date(Date.parse(asOf)-(days-i-1)*86400000).toISOString().slice(0,10))
  const state:(AzureStatus)[] = ['failed','warning','running','other','success']
  const filters = [
    {title:t('Result'),selected:statuses,update:setStatuses,options:state.map(value=>({value,label:t(labels[value]),count:items.filter(s=>s.status===value).length}))},
    {title:t('Protection'),selected:kinds,update:setKinds,options:[...new Set(items.map(s=>s.kind))].map(value=>({value,label:t(value),count:items.filter(s=>s.kind===value).length}))},
  ]
  function clear() {setStatuses([]);setKinds([]);setDate('');setNeedle('');setPage(undefined)}
  return <Panel title={t('Session history')} subtitle={t('Select a day or open an individual run.')} action={<History size={16}/>}>
    <div className={styles.timeline}>
      {dates.map(day=>{
        const dayRows = matches.filter(s=>s.at.startsWith(day))
        const worst = state.find(value=>dayRows.some(s=>s.status===value))
        const issues = dayRows.filter(s=>['warning','failed'].includes(s.status)).length
        const text = [day,t('{count} runs',{count:number(dayRows.length)}),t('Warnings and failures')+' · '+number(issues)].join(' · ')
        return <Tooltip key={day}><TooltipTrigger asChild>
          <button type="button" data-status={worst} aria-label={text} aria-pressed={day===date}
            onClick={()=>{setDate(day===date?'':day);setPage(0)}}/>
        </TooltipTrigger><TooltipContent>{text}</TooltipContent></Tooltip>
      })}
    </div>
    <div className={styles.timelineLabels}>
      <span>{dates[0].slice(5)}</span>{date ? <button onClick={()=>{setDate('');setPage(undefined)}}>{date} ×</button> : 'UTC'}<span>{dates.at(-1)?.slice(5)}</span>
    </div>
    <FilterWorkspace activeCount={count} onClear={clear} label={t('Session filters')}
      search={<SearchBox value={needle} label={t('Search sessions')} onChange={v=>{setNeedle(v);setPage(0)}}/>}
      filters={<FilterFields>{filters.map(f=><FilterFacet key={f.title} defaultOpen title={f.title} selected={f.selected}
        options={f.options} onChange={values=>{f.update(values);setPage(0)}}/>)}</FilterFields>}>
      {!rows.length ? <Empty>{t('No sessions match these filters.')}</Empty> :
        <div className={investigation.historyList}>
          {rows.slice(current*10,current*10+10).map(item=><button type="button" key={item.id}
            className={investigation.historyItem} aria-pressed={item.id===selected} onClick={()=>chooseSession(item.id)}>
            <div><Status status={item.status}/><Protection kinds={[item.kind]}/><ArrowRight size={14}/></div>
            <time dateTime={item.at}>{stamp(item.at)} UTC</time>
            <small>{duration(item.at,item.end)} · {t('Objects')} · {number(item.objectCount)}</small>
          </button>)}
        </div>}
      <Pager page={current} count={rows.length} label={t('sessions')} onChange={setPage}/>
      {selected && (index<0 || Math.floor(index/10)!==current) && <div className={ops.panelFoot}>
        {t('The selected run is outside this page or filter. Its details remain open.')}</div>}
    </FilterWorkspace>
  </Panel>
}

function Investigation({job,session,revision,source}:{job:AzureJobDetail;session:string;revision:number;source:string}) {
  const { t } = useI18n()
  const fetch = useCallback((signal:AbortSignal)=>{
    const query = new URLSearchParams({id:job.policy.id,session,source})
    if (revision) query.set('refresh','1')
    return load<JobRun>(query,signal)
  },[job.policy.id,session,source,revision])
  const {data,error} = useEvidence(fetch,revision)
  if (error) return <Notice>{azureMessage(t, error)}</Notice>
  return data ? <JobWorkspace key={data.data.id} job={job} run={data.data}/> :
    <DataLoading status={t('Reading workload results and policy logs…')}/>
}

function Detail({job,source,revision}:{job:AzureJobDetail;source:string;revision:number}) {
  const { number, stamp } = useAzureFormats()
  const { t } = useI18n()
  const query = useSearchParams()
  const {policy,sessions,objects,asOf} = job
  const days = query.get('days')==='30' ? 30 : 7
  const first = new Date(Date.parse(asOf)-(days-1)*86400000).toISOString().slice(0,10)
  const items = sessions.filter(item=>item.at>=first)
  const issues = items.filter(item=>['failed','warning'].includes(item.status)).length
  const session = query.get('session')||items[0]?.id
  const tab = query.get('tab')??'sessions'
  const tabs = [
    {id:'sessions',label:t('Sessions'),icon:Activity},
    {id:'scope',label:t('Protected objects'),icon:Server},
    {id:'settings',label:t('Policy settings'),icon:Settings},
  ]
  const retained = objects.reduce((count,item)=>count+item.retained,0)
  return <>
    {job.warnings.length>0 && <details className={ops.warnings}><summary>{t('Partial policy information')} · {number(job.warnings.length)}</summary>
      <ul>{job.warnings.map(warning=><li key={warning}><AzureWarning message={warning}/></li>)}</ul></details>}
    <div className={ops.metrics}>
      <div className={ops.metric}>
        <div className={ops.metricLabel}>{t('Latest result')}<Activity size={16}/></div>
        <div className={investigation.metricText}><Status status={policy.status}/></div>
        <p>{t('Last run · {date}',{date:policy.lastRun ? stamp(policy.lastRun)+' UTC' : t('Not reported')})}</p>
      </div>
      <Link className={ops.metric} href={hrefFor('sessions',{policy:policy.id,days:String(days)})+'&status=failed&status=warning'}>
        <div className={ops.metricLabel}>{t('Sessions to investigate')}<CircleAlert size={16}/></div>
        <div className={ops.metricValue+' '+(issues?ops.warning:'')}>{number(issues)}</div>
        <p>{t('{count} runs',{count:number(items.length)})} · {t('{count} days',{count:days})}</p>
      </Link>
      <button type="button" className={ops.metric+' '+styles.scope} onClick={()=>updateQuery({tab:'scope'})}>
        <div className={ops.metricLabel}>{t('Protected objects')}<Server size={16}/></div>
        <div className={ops.metricValue}>{number(policy.objectCount)}</div>
        <p>{t('Regions')} · {number(policy.regions.length)} · {t('{count} restore points',{count:number(retained)})} ({t('30 days')})</p>
      </button>
      <div className={ops.metric}>
        <div className={ops.metricLabel}>{t('Next run')}<CalendarDays size={16}/></div>
        <div className={investigation.metricText}>{!policy.enabled?t('Disabled'):policy.nextRun?stamp(policy.nextRun)+' UTC':
          policy.mode==='SLA'?t('Per SLA'):t('Not reported')}</div>
        <p>{policy.templateName || job.destinations[0]?.name || t(policy.type)}</p>
      </div>
    </div>
    <nav className={styles.nav} aria-label={t('Policy details')}>
      {tabs.map(({id,label,icon:Icon})=><button key={id} type="button" aria-pressed={tab===id}
        onClick={()=>updateQuery({tab:id,object:null,attempt:null})}><Icon size={15}/>{label}</button>)}
      {tab==='sessions' && <label className={azure.selector}>{t('History')}<select value={days}
        onChange={event=>updateQuery({days:event.target.value})}><option value="7">{t('7 days')}</option><option value="30">{t('30 days')}</option></select></label>}
    </nav>
    {tab==='settings'?<JobSettings job={job}/>:tab==='scope'?<JobScope job={job}/>:
      <div className={investigation.layout}>
        <RunHistory key={days} items={items} days={days} selected={session} asOf={asOf}/>
        {session ? <Investigation key={session} session={session} job={job} source={source} revision={revision}/> :
          <section className={ops.panel}><Empty>{t('No runs reported in this window.')}
            {days===7 && <Button size="sm" variant="outline" onClick={()=>updateQuery({days:'30'})}>{t('Show 30 days')}</Button>}</Empty></section>}
      </div>}
  </>
}

export function JobDetails({id}:{id:string}) {
  const { stamp } = useAzureFormats()
  const { t } = useI18n()
  const [revision,setRevision] = useState(0)
  const fetch = useCallback((signal:AbortSignal)=>{
    const query = new URLSearchParams({id})
    if (revision) query.set('refresh','1')
    return load<AzureJobDetail>(query,signal)
  },[id,revision])
  const {data,error,loading} = useEvidence(fetch,revision)
  const policy = data?.data.policy
  return <main className={ops.console}>
    <header className={ops.header}>
      <div>
        <Link className={azure.headerLink} href="/vbazure/jobs"><ArrowLeft size={13}/>{t('Jobs & policies')}</Link>
        <h1 className={styles.heading}>{policy?.name||t('Policy details')}</h1>
        {policy && <div className={investigation.jobMeta}>
          <span>{policy.enabled?t('Enabled'):t('Disabled')}</span>
          <span>{policy.mode==='SLA'?t('SLA policy'):t('Classic job')} · {t(policy.type)}</span>
          <Protection kinds={policy.protection}/>
        </div>}
      </div>
      <div className={investigation.actions}>
        {policy?.mode==='SLA' && <Button variant="outline" size="sm" asChild>
          <Link href={'/vbazure/sla?'+new URLSearchParams({policy:id})}>{t('SLA Radar')} <ArrowUpRight/></Link>
        </Button>}
        <Button variant="outline" size="sm" asChild>
          <Link href={hrefFor('atlas',{policy:id,days:'30'})}><DatabaseBackup/>{t('Object Atlas')}</Link>
        </Button>
        <Button variant="outline" size="sm" onClick={()=>setRevision(n=>n+1)} disabled={loading}>
          <RefreshCw className={loading?'animate-spin':''}/>{t('Refresh')}</Button>
      </div>
    </header>
    {error ? <Notice error>{azureMessage(t, error)}</Notice> : data ? <>
      <Detail key={data.source.id} job={data.data} source={data.source.id} revision={revision}/>
      <footer className={ops.footer}><span>{data.source.name} · {t('Updated {date}',{date:stamp(data.data.asOf)+' UTC'})}</span><span>{t('Azure appliance')} · UTC</span></footer>
    </> : <DataLoading status={t('Loading policy and session history…')}/>}
  </main>
}
