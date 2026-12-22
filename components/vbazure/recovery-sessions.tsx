'use client'
// Open Backup UI v1.6.0
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
import { useSearchParams } from 'next/navigation'
import { Activity, CircleCheck, CornerDownRight, FileText, FolderOpen, History, Map, RotateCcw, TriangleAlert } from 'lucide-react'
import { Empty, Notice, Panel, useEvidence } from '@/components/investigation/shared'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { applicationRequest } from '@/lib/api/application-request'
import { recoverySessionHref, type RecoveryHistory, type RecoverySession } from '@/lib/vbazure/recovery-sessions'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { duration, labels, Metric, Status } from './presentation'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'

type HistoryResponse = {source:{id:string;name:string};data:RecoveryHistory}
type Period = '7' | '30' | 'all'
const resultNames = {...labels,closed:'Closed',canceled:'Canceled',lastKnown:'Last known'}
const stateLabel = (state:string)=>state.replace(/([a-z])([A-Z])/g,'$1 $2')
const isMount = (row:RecoverySession)=>row.type==='FileLevelRestore' || row.type==='FileShareFileRestore'
const canBrowse = (row:RecoverySession)=>row.type==='FileLevelRestore' && !row.saved && !row.end &&
  row.status==='running' && row.state!=='Canceling' && row.filesReady

function result(row:RecoverySession) {
  if (row.saved && row.status==='running') return 'lastKnown'
  if (row.state==='Canceled') return isMount(row) ? 'closed' : 'canceled'
  return row.status
}

function Outcome({row}:{row:RecoverySession}) {
  const {t}=useI18n()
  const key=result(row)
  const label=t(resultNames[key])
  const state=t(stateLabel(row.state))
  const detail=row.saved ? key==='lastKnown' ? t('Saved')+' · '+state : t('Saved') :
    canBrowse(row) ? t('Ready to browse') : isMount(row) && key==='success' ? t('Closed') :
    key!=='closed' && state!==label && row.state!=='Error' ? state : ''
  return <>
    {key==='lastKnown' || key==='closed' || key==='canceled'
      ? <span className={ops.badge+' '+ops.neutral}><i className={ops.dot}/>{label}</span>
      : <Status status={key}/>}
    {detail && <span className={ui.secondary}>{detail}</span>}
  </>
}

function UtcTime({value,started}:{value?:string;started?:string}) {
  const {t,formatDate}=useI18n()
  if (!value) return <>—</>
  const title=started ? value+' · '+t('Duration')+' '+duration(started,value) : value
  return <time dateTime={value} title={title}>{formatDate(value,{dateStyle:'medium',timeZone:'UTC'})}
    <span className={ui.secondary}>{formatDate(value,{timeStyle:'medium',hourCycle:'h23',timeZone:'UTC'})}</span>
  </time>
}

function SessionLinks({row,href}:{row:RecoverySession;href:string}) {
  const {t}=useI18n()
  const context=' · '+(row.target || row.resource || t(row.operation))+' · '+row.id
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
    {row.type==='RestoreVms' && <Link prefetch={false} href={href+'#recovery-map'} className={ui.headerLink}
      aria-label={t('View diagram')+context}><Map size={14}/>{t('Diagram')}</Link>}
    {canBrowse(row) && <Link prefetch={false} href={href+'#guest-files'} className={ui.headerLink}
      aria-label={t('Browse files')+context}><FolderOpen size={14}/>{t('Files')}</Link>}
    <Link prefetch={false} href={href+'#session-log'} className={ui.headerLink}
      aria-label={(row.saved?t('View summary'):t('View session log'))+context}><FileText size={14}/>{row.saved?t('Summary'):t('Log')}</Link>
  </div>
}

function SessionRows({history,days,source}:{history:RecoveryHistory;days:Period;source:string}) {
  const {t,formatNumber:number}=useI18n()
  const {rows,complete}=history
  const link=(session:RecoverySession)=>recoverySessionHref(source,session.id)
  const base='/vbazure/recovery-center?days='+days
  const count=(n:number)=>complete ? number(n) : n ? number(n)+'+' : '—'
  const successes=rows.filter(row=>result(row)==='success')
  const vms=successes.filter(row=>row.type==='RestoreVms').length
  const running=rows.filter(row=>result(row)==='running').length
  const issues=rows.filter(row=>['warning','failed'].includes(result(row))).length
  const ready=rows.filter(canBrowse).length
  const controls=<label className={ui.selector}>{t('Period')}<select value={days} onChange={event=>updateQuery({days:event.target.value,date:null})}>
    <option value="all">{t('All history')}</option><option value="7">{t('7 days')}</option><option value="30">{t('30 days')}</option>
  </select></label>
  return <>
    {!complete && <Notice>{t('Recovery history is incomplete. Refresh before starting another restore.')}</Notice>}
    <div className={ops.metrics}>
      <Metric title={t('All recoveries')} icon={History} value={count(rows.length)} href={base}
        note={days==='all' ? t('All retained history') : t('{count} days',{count:number(Number(days))})+' · UTC'}/>
      <Metric title={t('Running')} icon={Activity} tone="running" value={count(running)} href={base+'&status=running'}
        note={ready ? t('Ready to browse')+' · '+number(ready) : t('Active sessions')}/>
      <Metric title={t('Successful')} icon={CircleCheck} tone="success" value={count(successes.length)} href={base+'&status=success'}
        note={vms ? t('Virtual machine restore')+' · '+number(vms) : t('Recovery sessions')}/>
      <Metric title={t('Needs attention')} icon={TriangleAlert} tone={issues?'warning':undefined} value={count(issues)}
        href={base+'&status=warning&status=failed'} note={t('Warnings and failures')}/>
    </div>
    {!rows.length ? <Panel title={t('Recovery history')} action={controls}>
      <Empty>
        <History size={22}/>
        <strong>{complete ? t('No recovery sessions in this period.') : t('Recovery sessions could not be verified.')}</strong>
        <p>{t('Choose a restore point in Protected Data.')}</p>
        {days!=='all' && <Button asChild variant="outline" size="sm"><Link href="/vbazure/recovery-center">{t('View full history')}</Link></Button>}
      </Empty>
    </Panel> : <InventoryTable name="recovery-sessions" title={t('Recovery history')} rows={rows} actions={controls}
      subtitle={t('Times are shown in UTC.')}
      placeholder={t('Search recovery sessions')}
      search={row=>[row.id,row.operation,t(row.operation),row.type,row.state,t(stateLabel(row.state)),resultNames[result(row)],t(resultNames[result(row)]),row.resource,row.target || '',row.policy,row.pointId,...row.regions]}
      fields={[
        {key:'operation',label:t('Operation'),values:row=>[row.operation],display:id=>t(id)},
        {key:'status',label:t('Result'),values:row=>[result(row)],display:id=>t(resultNames[id as keyof typeof resultNames] || id)},
        {key:'state',label:t('Session state'),values:row=>[row.state],display:id=>t(stateLabel(id))},
        {key:'region',label:t('Region'),values:row=>row.regions},
        {key:'policy',label:t('Policy'),values:row=>[row.policy]},
        {key:'date',label:t('Date (UTC)'),values:row=>row.at ? [row.at.slice(0,10)] : []},
        {key:'record',label:t('Record'),values:row=>[row.saved?'Saved':'Appliance'],display:id=>t(id)},
      ]}
      columns={[
        {id:'resource',label:t('Resource'),value:row=>[row.resource,row.target].filter(Boolean).join(' → ') || row.policy,
          render:row=><Link className={ui.titleLink} prefetch={false} href={link(row)} title={row.id}>
            <bdi>{row.resource || row.target || row.policy || t('Session')+' '+row.id.slice(0,8)}</bdi>
            {row.target && row.resource && row.target!==row.resource && <span className={ui.secondary}>
              <CornerDownRight className="inline-block mr-1" size={12} aria-label={t('Restored as')}/><bdi>{row.target}</bdi>
            </span>}
          </Link>},
        {id:'operation',label:t('Operation'),value:row=>t(row.operation),render:row=><>{t(row.operation)}
          {row.policy && (row.resource || row.target) && <span className={ui.secondary}>{row.policy}</span>}</>},
        {id:'status',label:t('Result'),value:row=>t(resultNames[result(row)]),render:row=><Outcome row={row}/>},
        {id:'region',label:t('Region'),value:row=>row.regions.join(', ') || '—'},
        {id:'started',label:t('Started'),kind:'date',value:row=>row.at,render:row=><UtcTime value={row.at}/>},
        {id:'ended',label:t('Finished'),kind:'date',value:row=>row.end,render:row=><UtcTime value={row.end} started={row.at}/>},
        {id:'point',label:t('Restore point'),value:row=>row.pointTime || row.pointId || '—',
          render:row=>row.pointTime ? <UtcTime value={row.pointTime}/> : row.pointId ? <span title={row.pointId}>{row.pointId.slice(0,8)}…</span> : '—'},
        {id:'session',label:t('Session'),value:row=>link(row),render:row=><SessionLinks href={link(row)} row={row}/>},
      ]}/>}
  </>
}

function HistoryView({days}:{days:Period}) {
  const {t}=useI18n()
  const [revision,setRevision]=useState(0)
  const refresh=useCallback(()=>setRevision(n=>n+1),[])
  const load=useCallback((signal:AbortSignal)=>applicationRequest<HistoryResponse>(
    '/api/vbazure/recovery-sessions?days='+days+(revision ? '&refresh=1' : ''),{signal}),[days,revision])
  const {data,error,loading}=useEvidence(load,revision)
  const running=data?.data.rows.some(row=>result(row)==='running')
  useEffect(()=>{
    if (!running || loading || error) return
    const timer=setInterval(()=>{if (!document.hidden) refresh()},20_000)
    return ()=>clearInterval(timer)
  },[running,loading,error,refresh])
  return <div className={ops.console}>
    <AzureHeader view="recovery" sourceName={data?.source.name} asOf={data?.data.asOf} onRefresh={refresh} refreshing={loading}
      actions={<Button asChild size="sm"><Link href="/vbazure/objects"><RotateCcw size={14}/>{t('Start recovery')}</Link></Button>}/>
    {error ? <Notice error>{error}</Notice> : data ?
      <SessionRows key={data.source.id} history={data.data} days={days} source={data.source.id}/> :
      <DataLoading status={t('Loading recovery sessions…')}/>}
  </div>
}

export function RecoverySessions() {
  const days=useSearchParams().get('days')
  const period=days==='7' || days==='30' ? days : 'all'
  return <HistoryView key={period} days={period}/>
}
