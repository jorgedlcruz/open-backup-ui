'use client'
// Open Backup UI v1.6.0
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
import { redirect, useSearchParams } from 'next/navigation'
import { Activity, CalendarClock, ChevronDown, CircleCheck, CircleX, Clock, DatabaseBackup, History, Plus, ShieldCheck, Timer, TriangleAlert } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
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
import { duration, hrefFor, InventoryWarnings, labels, Metric, Protection, Status, useAzureFormats } from './presentation'
import ops from '@/components/operations/operations.module.css'
import styles from './azure.module.css'

type View = 'jobs' | 'objects' | 'sessions'
const statusLabel = (value:string) => labels[value as AzureStatus] ?? value
const openRecord = (name:string, href:string) =>
  <Link className={styles.titleLink} href={href} prefetch={false}>{name}</Link>

function CreatePolicy() {
  const { t } = useI18n()
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button size="sm"><Plus/>{t('Create new')}<ChevronDown/></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-72 max-w-[calc(100vw-24px)]">
      <DropdownMenuLabel className="text-muted-foreground">{t('Azure VMs')}</DropdownMenuLabel>
      <DropdownMenuItem asChild>
        <Link href="/vbazure/jobs/create?kind=classic" className="py-2.5">
          <CalendarClock className="text-primary"/>
          <span><strong>{t('Classic policy')}</strong>
            <span className={styles.secondary}>{t('Set a schedule and retention.')}</span></span>
        </Link>
      </DropdownMenuItem>
      <DropdownMenuItem asChild>
        <Link href="/vbazure/jobs/create?kind=sla" className="py-2.5">
          <ShieldCheck className="text-primary"/>
          <span><strong>{t('SLA-based policy')}</strong>
            <span className={styles.secondary}>{t('Use an SLA and a storage profile.')}</span></span>
        </Link>
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
}

function Jobs({data}:{data:AzureInventory}) {
  const { number, stamp } = useAzureFormats()
  const { t } = useI18n()
  const policies = data.policies
  const counts = (mode:string) => policies.filter(row=>row.mode === mode).length
  const attention = policies.filter(p=>p.status==='warning' || p.status==='failed').length
  return <>
    <div className={ops.metrics}>
      <Metric title={t('Classic jobs')} icon={DatabaseBackup} value={counts('Classic')} note={t('Schedule-based protection')} href="/vbazure/jobs?mode=Classic"/>
      <Metric title={t('SLA policies')} icon={Timer} value={counts('SLA')} note={t('Template-based protection')} href="/vbazure/jobs?mode=SLA"/>
      <Metric title={t('Enabled')} icon={CircleCheck} value={policies.filter(p=>p.enabled).length} note={t('Jobs & policies')+' · '+number(policies.length)} href="/vbazure/jobs?state=Enabled"/>
      <Metric title={t('Needs attention')} icon={TriangleAlert} value={attention} tone={attention?'warning':'success'} note={t('Latest run warned or failed')} href="/vbazure/jobs?status=warning&status=failed"/>
    </div>
    <InventoryTable name="jobs" title={t('Job & policy inventory')} rows={policies} actions={<CreatePolicy/>}
      placeholder={t('Search jobs, SLA templates or descriptions')}
      search={row=>[row.name, row.id, row.templateName ?? '', row.description ?? '', row.type, t(row.type)]}
      fields={[
        {key:'mode',label:t('Policy mode'),display:t,values:p=>[p.mode]},
        {key:'protection',label:t('Protection type'),display:t,values:p=>p.protection},
        {key:'type',label:t('Object type'),display:t,values:p=>[p.type]},
        {key:'status',label:t('Last result'),values:p=>[p.status],display:value=>t(statusLabel(value))},
        {key:'state',label:t('State'),display:t,values:p=>[p.enabled?'Enabled':'Disabled']},
        {key:'region',label:t('Region'),values:p=>p.regions},
      ]}
      columns={[
        {id:'job',label:t('Job or policy'),value:p=>p.name,render:p=><>{openRecord(p.name,hrefFor('jobs',{policy:p.id}))}<span className={styles.secondary}>{t(p.type)}</span></>},
        {id:'mode',label:t('Mode'),value:p=>p.mode,render:p=><>{t(p.mode)}<span className={styles.secondary}>{p.templateName}</span></>},
        {id:'protection',label:t('Protection'),value:p=>p.protection.join(', '),render:p=><Protection kinds={p.protection}/>},
        {id:'objects',label:t('Objects'),value:p=>p.objectCount,render:p=><Link className={styles.headerLink} href={hrefFor('objects',{policy:p.id})}>{number(p.objectCount)}</Link>},
        {id:'status',label:t('Last result'),value:p=>labels[p.status],render:p=><Status status={p.status}/>},
        {id:'last',label:t('Last run (UTC)'),kind:'date',value:p=>p.lastRun,render:p=><time>{stamp(p.lastRun)}</time>},
        {id:'next',label:t('Next run (UTC)'),kind:'date',value:p=>p.nextRun,render:p=><time>{p.mode === 'SLA' && !p.nextRun ? t('Per SLA') : stamp(p.nextRun)}</time>},
        {id:'state',label:t('State'),value:p=>p.enabled?t('Enabled'):t('Disabled')},
      ]}/>
  </>
}

function Sessions({data, days}:{data:AzureInventory; days:7 | 30}) {
  const { number, stamp } = useAzureFormats()
  const { t } = useI18n()
  const rows = data.sessions
  const names = new Map(rows.map(row=>[row.policyId, row.name]))
  const policies = new Set(data.policies.map(row=>row.id))
  const counts = (status:AzureStatus) => rows.filter(s=>s.status === status).length
  return <>
    <div className={ops.metrics}>
      {(['success','warning','failed','running'] as const).map((status,i) =>
        <Metric key={status} title={t(labels[status])} icon={[CircleCheck,TriangleAlert,CircleX,Activity][i]} tone={status}
          value={number(counts(status))} note={t('Protection sessions')+' · '+t('{count} days',{count:days})} href={hrefFor('sessions',{status,days:String(days)})}/>)}
    </div>
    <InventoryTable name="sessions" title={t('Protection sessions')}
      actions={<label className={styles.selector}>{t('Period')}<select value={days} onChange={event=>updateQuery({days:event.target.value,date:null})}>
        <option value="7">{t('7 days')}</option><option value="30">{t('30 days')}</option>
      </select></label>}
      rows={rows} placeholder={t('Search sessions by policy, region or ID')}
      search={row=>[row.name,row.type,t(row.type),row.kind,t(row.kind),row.id,...row.regions]}
      fields={[
        {key:'status',label:t('Result'),values:r=>[r.status],display:value=>t(statusLabel(value))},
        {key:'protection',label:t('Protection type'),display:t,values:r=>[r.kind]},
        {key:'policy',label:t('Job or policy'),values:r=>r.policyId?[r.policyId]:[],display:id=>names.get(id)??t('Unknown policy')},
        {key:'region',label:t('Region'),values:r=>r.regions},
        {key:'date',label:t('Date (UTC)'),values:r=>[r.at.slice(0,10)]},
      ]}
      columns={[
        {id:'name',label:t('Job or policy'),value:r=>r.name,render:r=><>{openRecord(r.name,
          sessionHref(r.id,r.policyId && policies.has(r.policyId) ? r.policyId : undefined,{days:String(days)}))}
          <span className={styles.secondary}>{t(r.type)}</span></>},
        {id:'kind',label:t('Protection'),value:r=>r.kind,render:r=><Protection kinds={[r.kind]}/>},
        {id:'status',label:t('Result'),value:r=>r.status,render:r=><Status status={r.status}/>},
        {id:'start',label:t('Started (UTC)'),kind:'date',value:r=>r.at,render:r=><time>{stamp(r.at)}</time>},
        {id:'duration',label:t('Duration'),value:r=>duration(r.at,r.end),render:r=><span className={styles.line}><Clock size={13}/>{duration(r.at,r.end)}</span>},
        {id:'objects',label:t('Objects'),value:r=>r.objectCount},
        {id:'region',label:t('Regions'),value:r=>r.regions.join(', '),render:r=><span title={r.regions.join(', ')}>{r.regions.length > 1 ? t('Regions')+' · '+number(r.regions.length) : r.regions[0] || '—'}</span>},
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
  const { t } = useI18n()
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
        <Link href="/vbazure/recovery-center"><History/>{t('Recovery Center')}</Link>
      </Button>}/>
    {error && <Notice error>{azureMessage(t, error)} <Link href="/settings/data-sources" className="underline">{t('Data Sources')}</Link></Notice>}
    {!data && loading && <DataLoading status={t('Reading Azure policies and protected resources…')}/>}
    {data && <>
      <InventoryWarnings data={data}/>
      <List data={data} days={days}/>
      {selection && <InventoryDrawer key={selection} view={view} id={selection} data={data} point={query.get('point')}/>}
    </>}
  </div>
}
