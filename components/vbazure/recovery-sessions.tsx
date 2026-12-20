'use client'
// Open Backup UI v1.6.0
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Activity, CircleCheck, CornerDownRight, FileText, FolderOpen, History, Map, RotateCcw, TriangleAlert } from 'lucide-react'
import { Empty, Notice, Panel, useEvidence } from '@/components/investigation/shared'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { applicationRequest } from '@/lib/api/application-request'
import { recoverySessionHref, type RecoveryHistory, type RecoverySession } from '@/lib/vbazure/recovery-sessions'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { duration, labels, Metric, number, Status } from './presentation'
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
  const key=result(row)
  const label=resultNames[key]
  const state=stateLabel(row.state)
  const detail=row.saved ? key==='lastKnown' ? 'Saved · '+state : 'Saved' :
    canBrowse(row) ? 'Ready to browse' : isMount(row) && key==='success' ? 'Closed' :
    key!=='closed' && state!==label && state!=='Error' ? state : ''
  return <>
    {key==='lastKnown' || key==='closed' || key==='canceled'
      ? <span className={ops.badge+' '+ops.neutral}><i className={ops.dot}/>{label}</span>
      : <Status status={key}/>}
    {detail && <span className={ui.secondary}>{detail}</span>}
  </>
}

const dateFormat=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'})
function UtcTime({value,started}:{value?:string;started?:string}) {
  if (!value) return <>—</>
  const title=started ? value+' · Duration '+duration(started,value) : value
  return <time dateTime={value} title={title}>{dateFormat.format(new Date(value))}
    <span className={ui.secondary}>{value.slice(11,19)}</span>
  </time>
}

function SessionLinks({row,href}:{row:RecoverySession;href:string}) {
  const context=' · '+(row.target || row.resource || row.operation)+' · '+row.id
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
    {row.type==='RestoreVms' && <Link prefetch={false} href={href+'#recovery-map'} className={ui.headerLink}
      aria-label={'View diagram'+context}><Map size={14}/>Diagram</Link>}
    {canBrowse(row) && <Link prefetch={false} href={href+'#guest-files'} className={ui.headerLink}
      aria-label={'Browse files'+context}><FolderOpen size={14}/>Files</Link>}
    <Link prefetch={false} href={href+'#session-log'} className={ui.headerLink}
      aria-label={(row.saved?'View summary':'View log')+context}><FileText size={14}/>{row.saved?'Summary':'Log'}</Link>
  </div>
}

function SessionRows({history,days,source}:{history:RecoveryHistory;days:Period;source:string}) {
  const {rows,complete}=history
  const link=(session:RecoverySession)=>recoverySessionHref(source,session.id)
  const base='/vbazure/recovery-center?days='+days
  const count=(n:number)=>complete ? number(n) : n ? number(n)+'+' : '—'
  const successes=rows.filter(row=>result(row)==='success')
  const vms=successes.filter(row=>row.type==='RestoreVms').length
  const running=rows.filter(row=>result(row)==='running').length
  const issues=rows.filter(row=>['warning','failed'].includes(result(row))).length
  const ready=rows.filter(canBrowse).length
  const controls=<label className={ui.selector}>Period<select value={days} onChange={event=>updateQuery({days:event.target.value,date:null})}>
    <option value="all">All history</option><option value="7">7 days</option><option value="30">30 days</option>
  </select></label>
  return <>
    {!complete && <Notice>Recovery history is incomplete. Refresh to check recent requests before starting another restore.</Notice>}
    <div className={ops.metrics}>
      <Metric title="All recoveries" icon={History} value={count(rows.length)} href={base}
        note={days==='all' ? 'All available history' : 'Last '+days+' UTC days'}/>
      <Metric title="Running" icon={Activity} tone="running" value={count(running)} href={base+'&status=running'}
        note={ready ? number(ready)+' ready to browse' : 'Active sessions on the appliance'}/>
      <Metric title="Successful" icon={CircleCheck} tone="success" value={count(successes.length)} href={base+'&status=success'}
        note={vms ? 'Includes '+number(vms)+(vms===1?' VM restore':' VM restores') : 'Across all recovery types'}/>
      <Metric title="Needs attention" icon={TriangleAlert} tone={issues?'warning':undefined} value={count(issues)}
        href={base+'&status=warning&status=failed'} note="Warnings and failures"/>
    </div>
    {!rows.length ? <Panel title="Recovery history" action={controls}>
      <Empty>
        <History size={22}/>
        <strong>{complete ? 'No recovery sessions in this period.' : 'Recovery sessions could not be verified.'}</strong>
        <p>Choose a restore point in Protected Data to start a recovery.</p>
        {days!=='all' && <Button asChild variant="outline" size="sm"><Link href="/vbazure/recovery-center">Show all history</Link></Button>}
      </Empty>
    </Panel> : <InventoryTable name="recovery-sessions" title="Recovery history" rows={rows} actions={controls}
      subtitle="Open a VM diagram, browse a mounted file system or view the session log. Times are shown in UTC."
      placeholder="Search sources, restored names, operations, policies or session IDs"
      search={row=>[row.id,row.operation,row.type,row.state,resultNames[result(row)],row.resource,row.target || '',row.policy,row.pointId,...row.regions]}
      fields={[
        {key:'operation',label:'Operation',values:row=>[row.operation]},
        {key:'status',label:'Result',values:row=>[result(row)],display:id=>resultNames[id as keyof typeof resultNames] || id},
        {key:'state',label:'Session state',values:row=>[row.state],display:stateLabel},
        {key:'region',label:'Region',values:row=>row.regions},
        {key:'policy',label:'Policy',values:row=>[row.policy]},
        {key:'date',label:'Date (UTC)',values:row=>row.at ? [row.at.slice(0,10)] : []},
        {key:'record',label:'Record',values:row=>[row.saved?'Saved':'Appliance']},
      ]}
      columns={[
        {id:'resource',label:'Resource',value:row=>[row.resource,row.target].filter(Boolean).join(' → ') || row.policy,
          render:row=><Link className={ui.titleLink} prefetch={false} href={link(row)} title={row.id}>
            <bdi>{row.resource || row.target || row.policy || 'Session '+row.id.slice(0,8)}</bdi>
            {row.target && row.resource && row.target!==row.resource && <span className={ui.secondary}>
              <CornerDownRight className="inline-block mr-1" size={12} aria-label="Restored as"/><bdi>{row.target}</bdi>
            </span>}
          </Link>},
        {id:'operation',label:'Operation',value:row=>row.operation,render:row=><>{row.operation}
          {row.policy && (row.resource || row.target) && <span className={ui.secondary}>{row.policy}</span>}</>},
        {id:'status',label:'Result',value:row=>resultNames[result(row)],render:row=><Outcome row={row}/>},
        {id:'region',label:'Region',value:row=>row.regions.join(', ') || '—'},
        {id:'started',label:'Started',kind:'date',value:row=>row.at,render:row=><UtcTime value={row.at}/>},
        {id:'ended',label:'Finished',kind:'date',value:row=>row.end,render:row=><UtcTime value={row.end} started={row.at}/>},
        {id:'point',label:'Restore point',value:row=>row.pointTime || row.pointId || '—',
          render:row=>row.pointTime ? <UtcTime value={row.pointTime}/> : row.pointId ? <span title={row.pointId}>{row.pointId.slice(0,8)}…</span> : '—'},
        {id:'session',label:'Session',value:row=>link(row),render:row=><SessionLinks href={link(row)} row={row}/>},
      ]}/>}
  </>
}

function HistoryView({days}:{days:Period}) {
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
      actions={<Button asChild size="sm"><Link href="/vbazure/objects"><RotateCcw size={14}/>Start recovery</Link></Button>}/>
    {error ? <Notice error>{error}</Notice> : data ?
      <SessionRows key={data.source.id} history={data.data} days={days} source={data.source.id}/> :
      <DataLoading status="Reading recovery sessions…"/>}
  </div>
}

export function RecoverySessions() {
  const days=useSearchParams().get('days')
  const period=days==='7' || days==='30' ? days : 'all'
  return <HistoryView key={period} days={period}/>
}
