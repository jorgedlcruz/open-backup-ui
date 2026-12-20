'use client'
// Open Backup UI v1.6.0
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Activity, ArrowUpRight, CircleCheck, CircleX, History, RotateCw, TriangleAlert } from 'lucide-react'
import { Empty, Notice, Panel, useEvidence } from '@/components/investigation/shared'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { applicationRequest } from '@/lib/api/application-request'
import { recoverySessionHref, type RecoveryHistory, type RecoverySession } from '@/lib/vbazure/recovery-sessions'
import type { AzureStatus } from '@/lib/vbazure/model'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { labels, Metric, number, stamp, Status } from './presentation'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'

type HistoryResponse = {source:{id:string;name:string};data:RecoveryHistory}

function SessionRows({history,days,source}:{history:RecoveryHistory;days:7|30;source:string}) {
  const {rows,complete} = history
  const link = (session:RecoverySession)=>recoverySessionHref(source,session.id)
  const stateLabel = (state:string)=>state.replace(/([a-z])([A-Z])/g,'$1 $2')
  const controls = <label className={ui.selector}>Period<select value={days} onChange={event=>updateQuery({days:event.target.value,date:null})}>
    <option value="7">7 days</option><option value="30">30 days</option>
  </select></label>
  return <>
    {!complete && <Notice>Recovery history is incomplete. Refresh to check recent requests before starting another restore.</Notice>}
    <div className={ops.metrics}>
      {(['success','warning','failed','running'] as const).map((status,index)=>{
        const count=rows.filter(row=>row.status===status).length
        return <Metric key={status} title={status==='failed' ? 'Failed or canceled' : labels[status]}
          icon={[CircleCheck,TriangleAlert,CircleX,Activity][index]} tone={status}
          value={complete ? number(count) : count ? number(count)+'+' : '—'}
          note={'Recovery sessions · '+days+' days'} href={'/vbazure/sessions?view=recovery&days='+days+'&status='+status}/>
      })}
    </div>
    {!rows.length ? <Panel title="Recovery sessions" action={controls}>
      <Empty>
        <History size={22}/>
        <strong>{complete ? 'No recovery sessions reported in the last '+days+' UTC days.' : 'Recovery sessions could not be verified.'}</strong>
        <p>Restores, file recovery and archive retrievals appear here. If you just submitted a request, refresh before trying again.</p>
        <Button asChild variant="outline" size="sm"><Link href="/vbazure/objects">Protected Data<ArrowUpRight size={14}/></Link></Button>
      </Empty>
    </Panel> : <InventoryTable name="recovery-sessions" title="Recovery sessions" rows={rows} actions={controls}
      subtitle="Open a session to inspect its progress, log and available file recovery options."
      placeholder="Search operations, resources, policies or session IDs"
      search={row=>[row.id,row.operation,row.type,row.state,row.resource,row.policy,row.pointId,...row.regions]}
      fields={[
        {key:'status',label:'Result',values:row=>[row.status],display:id=>labels[id as AzureStatus] || id},
        {key:'operation',label:'Operation',values:row=>[row.operation]},
        {key:'state',label:'Session state',values:row=>[row.state],display:stateLabel},
        {key:'region',label:'Region',values:row=>row.regions},
        {key:'date',label:'Date (UTC)',values:row=>row.at ? [row.at.slice(0,10)] : []},
      ]}
      columns={[
        {id:'operation',label:'Operation',value:row=>row.operation,render:row=><>
          <Link prefetch={false} className={ui.titleLink} href={link(row)}>{row.operation}</Link>
          <span className={ui.secondary}>{row.id}</span></>},
        {id:'status',label:'Result',value:row=>row.state,render:row=><>
          <Status status={row.status}/>{!['Success','Warning','Error','Running','Unknown'].includes(row.state) &&
            <span className={ui.secondary}>{stateLabel(row.state)}</span>}</>},
        {id:'resource',label:'Resource or policy',value:row=>[row.resource,row.policy].filter(Boolean).join(' · '),
          render:row=><>{row.resource || row.policy || '—'}{row.resource && row.policy && <span className={ui.secondary}>{row.policy}</span>}</>},
        {id:'started',label:'Started (UTC)',kind:'date',value:row=>row.at,render:row=><time>{stamp(row.at)}</time>},
        {id:'ended',label:'Finished (UTC)',kind:'date',value:row=>row.end,render:row=><time>{stamp(row.end)}</time>},
        {id:'region',label:'Region',value:row=>row.regions.join(', ') || '—'},
        {id:'point',label:'Restore point',value:row=>row.pointTime || row.pointId || '—',
          render:row=>row.pointTime ? <time>{stamp(row.pointTime)} UTC</time> : row.pointId || '—'},
        {id:'log',label:'Session log',value:row=>row.id,render:row=>{
          const files=row.type==='FileLevelRestore' && !row.end && row.status==='running' && row.state!=='Canceling'
          return <Link prefetch={false} href={link(row)+(files?'#guest-files':'#session-log')} className={ui.headerLink}>
            {files ? row.filesReady ? 'Browse files' : 'Preparing files' : 'View log'}<ArrowUpRight size={14}/></Link>
        }},
      ]}/>}
  </>
}

function HistoryView({days}:{days:7|30}) {
  const [revision,setRevision]=useState(0)
  const refresh=useCallback(()=>setRevision(n=>n+1),[])
  const load=useCallback((signal:AbortSignal)=>applicationRequest<HistoryResponse>(
    '/api/vbazure/recovery-sessions?days='+days+(revision ? '&refresh=1' : ''),{signal}),[days,revision])
  const {data,error,loading}=useEvidence(load,revision)
  const running=data?.data.rows.some(row=>row.status==='running')
  useEffect(()=>{
    if (!running || loading || error) return
    const timer=setInterval(()=>{if (!document.hidden) refresh()},20_000)
    return ()=>clearInterval(timer)
  },[running,loading,error,refresh])
  return <div className={ops.console}>
    <AzureHeader view="sessions" sourceName={data?.source.name} asOf={data?.data.asOf} onRefresh={refresh} refreshing={loading}
      actions={<Button asChild size="sm" variant="outline"><Link href="/vbazure/sessions"><RotateCw size={14}/>Protection sessions</Link></Button>}/>
    {error ? <Notice error>{error}</Notice> : data ?
      <SessionRows key={data.source.id} history={data.data} days={days} source={data.source.id}/> :
      <DataLoading status="Reading recovery sessions…"/>}
  </div>
}

export function RecoverySessions() {
  const days=useSearchParams().get('days')==='7' ? 7 : 30
  return <HistoryView key={days} days={days}/>
}
