'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Activity, Archive, Camera, CircleCheck, CircleX, Clock, DatabaseBackup, ShieldCheck, Timer, TriangleAlert } from 'lucide-react'
import { Notice } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import type { AzureInventory, AzureStatus } from '@/lib/vbazure/model'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { InventoryDrawer } from './inventory-drawer'
import { useAzureInventory } from './use-inventory'
import { bytes, duration, hrefFor, InventoryWarnings, labels, Metric, number, Protection, stamp, Status } from './presentation'
import ops from '@/components/operations/operations.module.css'
import styles from './azure.module.css'

type View = 'jobs' | 'objects' | 'sessions'
const statusLabel = (value:string) => labels[value as AzureStatus] ?? value
const openRecord = (name:string, key:string, id:string) =>
  <button type="button" className={styles.titleLink} onClick={()=>updateQuery({[key]:id})}>{name}</button>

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
        {id:'job',label:'Job or policy',value:p=>p.name,render:p=><>{openRecord(p.name,'policy',p.id)}<span className={styles.secondary}>{p.type}</span></>},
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

function Objects({data}:{data:AzureInventory}) {
  const names = new Map(data.policies.map(p=>[p.id,p.name]))
  const policyName = (id:string) => names.get(id) ?? 'Unknown policy'
  const objects = data.objects
  return <>
    <div className={ops.metrics}>
      <Metric title="Protected objects" icon={ShieldCheck} value={objects.length} note={new Set(objects.map(o=>o.region).filter(Boolean)).size+' regions'} href="/vbazure/objects"/>
      {(['Snapshot','Backup','Archive'] as const).map((kind,index)=>
        <Metric key={kind} title={['Snapshots','Backups','Archives'][index]} icon={[Camera,DatabaseBackup,Archive][index]}
          value={objects.filter(o=>o.protection.includes(kind)).length} note="Objects with retained points"
          href={hrefFor('objects',{protection:kind})}/>)}
    </div>
    <InventoryTable name="objects" title="Protected objects" rows={objects}
      subtitle="One row per resource. An object can have more than one type of protection."
      placeholder="Search objects, policies, regions or resource groups"
      search={o=>[o.name,o.resourceGroup,o.subscription,o.region,o.type,o.resourceId,...o.policyIds.map(policyName)]}
      fields={[
        {key:'protection',label:'Protection type',values:o=>o.protection},
        {key:'type',label:'Object type',values:o=>[o.type]},
        {key:'policy',label:'Job or policy',values:o=>o.policyIds,display:policyName},
        {key:'region',label:'Region',values:o=>[o.region]},
        {key:'subscription',label:'Subscription',values:o=>[o.subscription]},
        {key:'group',label:'Resource group',values:o=>[o.resourceGroup]},
      ]}
      columns={[
        {id:'object',label:'Object name',value:o=>o.name,render:o=><>{openRecord(o.name,'object',o.id)}<span className={styles.secondary}>{o.type}</span></>},
        {id:'region',label:'Region',value:o=>o.region||'—'},
        {id:'group',label:'Resource group',value:o=>o.resourceGroup,render:o=><>{o.resourceGroup||'—'}<span className={styles.secondary}>{o.subscription}</span></>},
        {id:'kind',label:'Protection',value:o=>o.protection.join(', '),render:o=><Protection kinds={o.protection}/>},
        {id:'policy',label:'Jobs & policies',value:o=>o.policyIds.map(policyName).join(', '),render:o=>o.policyIds.length ? o.policyIds.map(id=><Link key={id} className={styles.headerLink} href={hrefFor('jobs',{policy:id})}>{policyName(id)}</Link>) : '—'},
        {id:'size',label:'Source size',value:o=>o.sizeBytes,render:o=>bytes(o.sizeBytes)},
        {id:'latest',label:'Latest point (UTC)',value:o=>o.points[0]?.at,kind:'date',render:o=><time>{stamp(o.points[0]?.at)}</time>},
        {id:'points',label:'Points · 30d',value:o=>o.points.length,render:o=><Link className={styles.headerLink} href={hrefFor('atlas',{object:o.id,days:'30'})}>{o.pointsComplete?number(o.points.length):o.points.length ? o.points.length+'+' : 'Unknown'}</Link>},
      ]}/>
  </>
}

function Sessions({data, days}:{data:AzureInventory; days:7 | 30}) {
  const rows = data.sessions
  const names = new Map(rows.map(row=>[row.policyId, row.name]))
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
        {id:'name',label:'Job or policy',value:r=>r.name,render:r=><>{openRecord(r.name,'session',r.id)}<span className={styles.secondary}>{r.type}</span></>},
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
  const days = view === 'sessions' && query.get('days') === '7' ? 7 : 30
  const { data, asOf, sourceName, loading, error, refresh } = useAzureInventory({days})
  const selection = query.get(({jobs:'policy',objects:'object',sessions:'session'})[view])
  const List = {jobs:Jobs, objects:Objects, sessions:Sessions}[view]
  return <div className={ops.console}>
    <AzureHeader view={view} asOf={asOf} sourceName={sourceName} refreshing={loading} onRefresh={refresh}/>
    {error && <Notice error>{error} <Link href="/settings/data-sources" className="underline">Data Sources</Link></Notice>}
    {!data && loading && <DataLoading status="Reading Azure policies and protected resources…"/>}
    {data && <>
      <InventoryWarnings data={data}/>
      <List data={data} days={days}/>
      {selection && <InventoryDrawer key={selection} view={view} id={selection} data={data} point={query.get('point')}/>}
    </>}
  </div>
}
