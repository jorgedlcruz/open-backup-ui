'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { redirect, useSearchParams } from 'next/navigation'
import { Activity, CircleCheck, CircleX, Clock, DatabaseBackup, History, Timer, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Objects } from './object-inventory'
import { Notice } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import type { AzureInventory, AzureStatus } from '@/lib/vbazure/model'
import { legacyAzureDetail, sessionHref } from '@/lib/vbazure/links'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { InventoryDrawer } from './inventory-drawer'
import { useAzureInventory } from './use-inventory'
import { duration, hrefFor, InventoryWarnings, labels, Metric, number, Protection, stamp, Status } from './presentation'
import ops from '@/components/operations/operations.module.css'
import styles from './azure.module.css'

type View = 'jobs' | 'objects' | 'sessions'
const statusLabel = (value:string) => labels[value as AzureStatus] ?? value
const openRecord = (name:string, href:string) =>
  <Link className={styles.titleLink} href={href} prefetch={false}>{name}</Link>

function Jobs({data}:{data:AzureInventory}) {
  const policies = data.policies
  const counts = (mode:string) => policies.filter(row=>row.mode === mode).length
  const attention = policies.filter(p=>p.status==='warning' || p.status==='failed').length
  return <>
    <div className={ops.metrics}>
      <Metric title="Classic jobs" icon={DatabaseBackup} value={counts('Classic')} note="Schedule-based protection" href="/vbazure/jobs?mode=Classic"/>
      <Metric title="SLA policies" icon={Timer} value={counts('SLA')} note="Template-based protection" href="/vbazure/jobs?mode=SLA"/>
      <Metric title="Enabled" icon={CircleCheck} value={policies.filter(p=>p.enabled).length} note={'Of '+policies.length+' jobs and policies'} href="/vbazure/jobs?state=Enabled"/>
      <Metric title="Needs attention" icon={TriangleAlert} value={attention} tone={attention?'warning':'success'} note="Latest run warned or failed" href="/vbazure/jobs?status=warning&status=failed"/>
    </div>
    <InventoryTable name="jobs" title="Job & policy inventory" rows={policies}
      subtitle="Select a policy to inspect its scope, service levels and run history."
      placeholder="Search jobs, SLA templates or descriptions"
      search={row=>[row.name, row.id, row.templateName ?? '', row.description ?? '', row.type]}
      fields={[
        {key:'mode',label:'Policy mode',values:p=>[p.mode]},
        {key:'protection',label:'Protection type',values:p=>p.protection},
        {key:'type',label:'Object type',values:p=>[p.type]},
        {key:'status',label:'Last result',values:p=>[p.status],display:statusLabel},
        {key:'state',label:'State',values:p=>[p.enabled?'Enabled':'Disabled']},
        {key:'region',label:'Region',values:p=>p.regions},
      ]}
      columns={[
        {id:'job',label:'Job or policy',value:p=>p.name,render:p=><>{openRecord(p.name,hrefFor('jobs',{policy:p.id}))}<span className={styles.secondary}>{p.type}</span></>},
        {id:'mode',label:'Mode',value:p=>p.mode,render:p=><>{p.mode}<span className={styles.secondary}>{p.templateName}</span></>},
        {id:'protection',label:'Protection',value:p=>p.protection.join(', '),render:p=><Protection kinds={p.protection}/>},
        {id:'objects',label:'Objects',value:p=>p.objectCount,render:p=><Link className={styles.headerLink} href={hrefFor('objects',{policy:p.id})}>{number(p.objectCount)}</Link>},
        {id:'status',label:'Last result',value:p=>labels[p.status],render:p=><Status status={p.status}/>},
        {id:'last',label:'Last run (UTC)',kind:'date',value:p=>p.lastRun,render:p=><time>{stamp(p.lastRun)}</time>},
        {id:'next',label:'Next run (UTC)',kind:'date',value:p=>p.nextRun,render:p=><time>{p.mode === 'SLA' && !p.nextRun ? 'Per SLA' : stamp(p.nextRun)}</time>},
        {id:'state',label:'State',value:p=>p.enabled?'Enabled':'Disabled'},
      ]}/>
  </>
}

function Sessions({data, days}:{data:AzureInventory; days:7 | 30}) {
  const rows = data.sessions
  const names = new Map(rows.map(row=>[row.policyId, row.name]))
  const policies = new Set(data.policies.map(row=>row.id))
  const counts = (status:AzureStatus) => rows.filter(s=>s.status === status).length
  return <>
    <div className={ops.metrics}>
      {(['success','warning','failed','running'] as const).map((status,i) =>
        <Metric key={status} title={labels[status]} icon={[CircleCheck,TriangleAlert,CircleX,Activity][i]} tone={status}
          value={number(counts(status))} note={'Protection sessions · '+days+' days'} href={hrefFor('sessions',{status,days:String(days)})}/>)}
    </div>
    <InventoryTable name="sessions" title="Protection sessions" subtitle={'Last '+days+' UTC days. Successful SLA scheduler checks with no objects are excluded.'}
      actions={<label className={styles.selector}>Period<select value={days} onChange={event=>updateQuery({days:event.target.value,date:null})}>
        <option value="7">7 days</option><option value="30">30 days</option>
      </select></label>}
      rows={rows} placeholder="Search sessions by policy, region or ID"
      search={row=>[row.name,row.type,row.kind,row.id,...row.regions]}
      fields={[
        {key:'status',label:'Result',values:r=>[r.status],display:statusLabel},
        {key:'protection',label:'Protection type',values:r=>[r.kind]},
        {key:'policy',label:'Job or policy',values:r=>r.policyId?[r.policyId]:[],display:id=>names.get(id)??'Unknown policy'},
        {key:'region',label:'Region',values:r=>r.regions},
        {key:'date',label:'Date (UTC)',values:r=>[r.at.slice(0,10)]},
      ]}
      columns={[
        {id:'name',label:'Job or policy',value:r=>r.name,render:r=><>{openRecord(r.name,
          sessionHref(r.id,r.policyId && policies.has(r.policyId) ? r.policyId : undefined,{days:String(days)}))}
          <span className={styles.secondary}>{r.type}</span></>},
        {id:'kind',label:'Protection',value:r=>r.kind,render:r=><Protection kinds={[r.kind]}/>},
        {id:'status',label:'Result',value:r=>r.status,render:r=><Status status={r.status}/>},
        {id:'start',label:'Started (UTC)',kind:'date',value:r=>r.at,render:r=><time>{stamp(r.at)}</time>},
        {id:'duration',label:'Duration',value:r=>duration(r.at,r.end),render:r=><span className={styles.line}><Clock size={13}/>{duration(r.at,r.end)}</span>},
        {id:'objects',label:'Objects',value:r=>r.objectCount},
        {id:'region',label:'Regions',value:r=>r.regions.join(', '),render:r=><span title={r.regions.join(', ')}>{r.regions.length > 1 ? r.regions.length+' regions' : r.regions[0] || '—'}</span>},
      ]}/>
  </>
}

export function InventoryConsole({view}:{view:View}) {
  const query = useSearchParams()
  if (view==='sessions' && query.get('view')==='recovery') {
    const filters=new URLSearchParams(query.toString())
    filters.delete('view')
    redirect('/vbazure/recovery-center'+(filters.size ? '?'+filters : ''))
  }
  return <Inventory view={view}/>
}

function Inventory({view}:{view:View}) {
  const query = useSearchParams()
  const days = view === 'sessions' && query.get('days') === '7' ? 7 : 30
  const { data, asOf, sourceName, loading, error, refresh } = useAzureInventory({days})
  const legacy = legacyAzureDetail(view,query,data)
  if (legacy) redirect(legacy)
  const selection = query.get(({jobs:'policy',objects:'object',sessions:'session'})[view])
  const List = {jobs:Jobs, objects:Objects, sessions:Sessions}[view]
  return <div className={ops.console}>
    <AzureHeader view={view} asOf={asOf} sourceName={sourceName} refreshing={loading} onRefresh={refresh}
      actions={view==='sessions' && <Button size="sm" variant="outline" asChild>
        <Link href="/vbazure/recovery-center"><History/>Recovery Center</Link>
      </Button>}/>
    {error && <Notice error>{error} <Link href="/settings/data-sources" className="underline">Data Sources</Link></Notice>}
    {!data && loading && <DataLoading status="Reading Azure policies and protected resources…"/>}
    {data && <>
      <InventoryWarnings data={data}/>
      <List data={data} days={days}/>
      {selection && <InventoryDrawer key={selection} view={view} id={selection} data={data} point={query.get('point')}/>}
    </>}
  </div>
}
