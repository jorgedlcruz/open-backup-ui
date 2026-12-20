'use client'
// Open Backup UI v1.6.0
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ArrowUpRight, ChevronRight, Clock3, Cpu, Database, Gauge, MapPin, Server, Timer, type LucideIcon } from 'lucide-react'
import { Empty, Notice, Panel, useEvidence } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { DataLoading } from '@/components/ui/data-loading'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { applicationRequest } from '@/lib/api/application-request'
import { cn } from '@/lib/utils'
import { workerDuration, type AzureWorker, type WorkerRegion, type WorkerReport } from '@/lib/vbazure/workers'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { hrefFor, useAzureFormats } from './presentation'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './worker.module.css'

type Response = {source: {id: string; name: string}; data: WorkerReport; asOf: string}

const names: Record<string,string> = {NoIssues:'No issues', PendingRemoval:'Pending removal'}
function State({state}: {state:string}) {
  const { t } = useI18n()
  const tone = ['Optimized', 'NoIssues', 'Idle'].includes(state) ? ops.success
    : ['Throttled', 'Exceeded', 'Recovering'].includes(state) ? ops.warning
    : ['Busy', 'Creating', 'Starting'].includes(state) ? ops.active : ops.neutral
  return <span className={cn(ops.badge, tone)}><i className={ops.dot}/>{t(names[state] ?? (state || 'Not reported'))}</span>
}

function Stat({label, icon:Icon, value, detail}:{label:string; icon:LucideIcon; value:string; detail:string}) {
  return <div className={cn(ops.metric, ui.metric, styles.stat)}>
    <div className={ops.metricLabel}>{label}<Icon size={17}/></div>
    <strong className={ops.metricValue}>{value}</strong><p>{detail}</p>
  </div>
}

function countLabel(number:(n:number)=>string, n:number, complete:boolean) {
  return complete ? number(n) : n > 0 ? number(n) + '+' : '—'
}

function Statistics({report}:{report:WorkerReport}) {
  const { number } = useAzureFormats()
  const { t } = useI18n()
  const {statistics:s, workers, regions, complete} = report
  const profileCount = regions.filter(region=>region.profile).length
  const networks = regions.reduce((sum,region)=>sum + region.networks.length, 0)
  return <div className={ops.metrics}>
    <Stat label={t('Worker inventory')} icon={Server} value={countLabel(number, workers.length, complete.workers)}
      detail={t('Running') + ' ' + number(s.running)}/>
    <Stat label={t('Regional profiles')} icon={MapPin} value={countLabel(number, profileCount, complete.profiles)}
      detail={t('Network configurations') + ' ' + countLabel(number, networks, complete.networks)}/>
    <Stat label={t('Workers used')} icon={Gauge} value={number(s.used)}
      detail={t('Deployed') + ' ' + number(s.deployed) + ' · ' + t('Last 24 hours')}/>
    <Stat label={t('Total cycle time')} icon={Timer} value={workerDuration(s.cycleMs)}
      detail={t('Last 24 hours')}/>
  </div>
}

function showRegion(id:string) { updateQuery({location:id,worker:null}) }
function showWorker(id:string) { updateQuery({worker:id,location:null}) }

function Regions({report}:{report:WorkerReport}) {
  const { number } = useAzureFormats()
  const { t } = useI18n()
  const {regions,complete} = report
  const scale = Math.max(1, ...regions.map(r=>r.profile?.max ?? 0))
  return <Panel title={t('Regional capacity')} action={<span className={ops.smallTag}>{t('Worker profiles')}</span>}>
    {!regions.length ? <Empty>{t('No data')}</Empty> :
      <div className={styles.regions}>
        <div className={cn(styles.regionRow, styles.head)}>
          <span>{t('Region')}</span><span>{t('Configured')}</span><span>{t('Minimum')} / {t('Maximum')}</span><span>{t('Workers')}</span>
        </div>
        {regions.map(region=>{
          const {min,max} = region.profile ?? {}
          const modes = [...new Set(region.networks.map(n=>n.mode).filter(Boolean))]
          return <button key={region.id} type="button" className={styles.regionRow} onClick={()=>showRegion(region.id)}>
            <span><strong>{region.name}</strong><small>{modes.length ? modes.map(mode=>t(mode)).join(' · ') : t('Not reported')}</small></span>
            <span className={styles.track} aria-hidden="true">
              {max !== undefined && <i style={{width:(max / scale * 100) + '%'}}>
                {max > 0 && min !== undefined && <b style={{width:Math.min(min / max * 100, 100) + '%'}}/>}
              </i>}
            </span>
            <span>{number(min)} / {number(max)}</span>
            <span>{countLabel(number, region.workers.length,complete.workers)}</span>
            <ChevronRight size={14} />
          </button>
        })}
        <div className={styles.legend}><span>{t('Minimum')}</span><span>{t('Additional capacity')}</span></div>
      </div>}
  </Panel>
}

function Bottlenecks({report}:{report:WorkerReport}) {
  const { t } = useI18n()
  const {wait, quota, storage, regions} = report
  function location(name:string) {
    const region = name && regions.find(r=>r.name.toLowerCase() === name.toLowerCase())
    return region ? <button type="button" className={ui.headerLink} onClick={()=>showRegion(region.id)}>{name}<ArrowUpRight size={13}/></button> : name
  }
  return <Panel title={t('Bottlenecks')} action={<span className={ui.line}>{t('Wait time')} <State state={wait.state}/></span>}>
    <div className={styles.signals}>
      <div className={styles.wait}>
        <div><span><Clock3 size={14}/>{t('Average wait')}</span><strong>{workerDuration(wait.averageMs)}</strong></div>
        <div><span>{t('Peak wait')} {location(wait.region)}</span><strong>{workerDuration(wait.peakMs)}</strong></div>
      </div>
      {wait.state === 'Exceeded' && <p>{t('Review the maximum worker count and VM sizes in the peak region.')}</p>}
      <div className={styles.signal}><Cpu size={16}/><span>{t('vCPU quota')}</span>{location(quota.region)}<State state={quota.state}/></div>
      {quota.state === 'Exceeded' && <p>{t('Check the regional vCPU limit for the configured VM families.')}</p>}
      <div className={styles.signal}><Database size={16}/><span>{t('Storage account')}</span>{location(storage.region)}<State state={storage.state}/></div>
      {storage.state === 'Throttled' && <p>{t('Check request limits and throughput.')}{storage.account && ' · ' + storage.account}</p>}
    </div>
  </Panel>
}

function Workers({report}:{report:WorkerReport}) {
  const { t } = useI18n()
  return <InventoryTable name="workers" rows={report.workers} title={t('Worker inventory')}
    subtitle={t('Review worker capacity and processing delays.')}
    placeholder={t('Search workers, hosts, sizes or networks')}
    search={w=>[w.name,w.host,w.id,w.size,w.region,w.network,w.subnet,w.status,w.profile]}
    fields={[
      {key:'region',label:t('Region'),values:w=>[w.region]},
      {key:'status',label:t('Status'),values:w=>[w.status],display:state=>t(names[state] ?? state)},
      {key:'profile',label:t('Profile'),values:w=>[w.profile]},
      {key:'size',label:t('VM size'),values:w=>[w.size]},
      {key:'network',label:t('Virtual network'),values:w=>[w.network]},
    ]}
    columns={[
      {id:'name',label:t('Worker'),value:w=>w.name,render:w=><><button type="button" className={ui.titleLink} onClick={()=>showWorker(w.id)}>{w.name}</button>
        {w.host && <span className={ui.secondary}>{w.host}</span>}</>},
      {id:'status',label:t('Status'),value:w=>w.status,render:w=><State state={w.status}/>},
      {id:'region',label:t('Region'),value:w=>w.region,render:w=>w.regionId ?
        <button type="button" className={ui.headerLink} onClick={()=>showRegion(w.regionId)}>{w.region}<ArrowUpRight size={13}/></button> : '—'},
      {id:'profile',label:t('Profile'),value:w=>w.profile || '—'},
      {id:'size',label:t('VM size'),value:w=>w.size || '—'},
      {id:'network',label:t('Virtual network'),value:w=>w.network || '—'},
      {id:'subnet',label:t('Subnet'),value:w=>w.subnet || '—'},
    ]}/>
}

function RegionDetail({region,report}:{region:WorkerRegion;report:WorkerReport}) {
  const { number } = useAzureFormats()
  const { t } = useI18n()
  const {profile} = region
  const members = report.workers.filter(item=>item.regionId === region.id)
  return <>
    <dl className={ui.info}>
      <dt>{t('Minimum')}</dt><dd>{number(profile?.min)}</dd>
      <dt>{t('Maximum')}</dt><dd>{number(profile?.max)}</dd>
      {profile?.sizes.map(({tier,size})=><div className={styles.pair} key={tier}><dt>{t('VM size')} · {t(tier)}</dt><dd>{size}</dd></div>)}
    </dl>
    <section>
      <h3>{t('Workers')}</h3>
      {members.length ? members.map(worker=><button type="button" key={worker.id} className={cn(ui.record,styles.member)} onClick={()=>showWorker(worker.id)}>
        <strong className={ui.titleLink}>{worker.name}</strong><State state={worker.status}/>
      </button>) : <p className={ui.secondary}>{report.complete.workers ? t('No data') : t('Worker inventory is incomplete.')}</p>}
    </section>
    <section><h3>{t('Network configurations')}</h3>
      {region.networks.length ? region.networks.map((network,i)=>
        <dl key={i} className={cn(ui.info, styles.network)}>
          <dt>{t('Configuration')}</dt><dd>{network.mode ? t(network.mode) : '—'}</dd>
          <dt>{t('Subscription')}</dt><dd>{network.subscription||'—'}</dd>
          <dt>{t('Resource group')}</dt><dd>{network.resourceGroup||'—'}</dd>
          <dt>{t('Virtual network')}</dt><dd>{network.name||'—'}</dd>
          <dt>{t('Subnet')}</dt><dd>{network.subnet||'—'}</dd>
          <dt>{t('Security group')}</dt><dd>{network.securityGroup||'—'}</dd>
          <dt>{t('File recovery IPs')}</dt><dd>{network.privateOnly == null ? '—' : network.privateOnly ? t('Private only') : t('Public IP allowed')}</dd>
        </dl>) : <p className={ui.secondary}>{t('Not reported')}</p>}
    </section>
    <div className={ui.tags}>
      <Link className={ui.headerLink} href={hrefFor('objects',{region:region.name})}>{t('Protected objects')}<ArrowUpRight size={14}/></Link>
      <Link className={ui.headerLink} href={hrefFor('jobs',{region:region.name})}>{t('Jobs & policies')}<ArrowUpRight size={14}/></Link>
      <Link className={ui.headerLink} href={hrefFor('sessions',{region:region.name})}>{t('Sessions')}<ArrowUpRight size={14}/></Link>
    </div>
  </>
}

function WorkerDetail({worker}:{worker:AzureWorker}) {
  const { t } = useI18n()
  return <dl className={ui.info}>
    <dt>{t('Status')}</dt><dd><State state={worker.status}/></dd>
    <dt>{t('Region')}</dt><dd>{worker.regionId ? <button type="button" className={ui.headerLink} onClick={()=>showRegion(worker.regionId)}>{worker.region}<ArrowUpRight size={13}/></button> : '—'}</dd>
    <dt>{t('Availability zone')}</dt><dd>{worker.zone || '—'}</dd>
    <dt>{t('VM size')}</dt><dd>{worker.size || '—'}</dd>
    <dt>{t('Profile')}</dt><dd>{worker.profile || '—'}</dd>
    <dt>{t('Host')}</dt><dd>{worker.host || '—'}</dd>
    <dt>{t('Network')}</dt><dd>{worker.network || '—'}</dd>
    <dt>{t('Subnet')}</dt><dd>{worker.subnet || '—'}</dd>
    <dt>{t('Resource ID')}</dt><dd>{worker.id}</dd>
  </dl>
}

function Dashboard({report}:{report:WorkerReport}) {
  const { t } = useI18n()
  const query = useSearchParams()
  const workerId = query.get('worker'), location = query.get('location')
  const worker = report.workers.find(w=>w.id===workerId)
  const region = report.regions.find(r=>r.id===location)
  return <>
    {!!report.warnings.length && <Notice>{report.warnings.map(warning=>t(warning)).join(' ')}</Notice>}
    <Statistics report={report}/>
    <div className={styles.panels}>
      <Regions report={report}/>
      <Bottlenecks report={report}/>
    </div>
    <Workers report={report}/>
    {(workerId || location) && <Sheet open onOpenChange={open=>{if(!open) updateQuery({worker:null, location:null},true)}}>
      <SheetContent className={ui.sheet}>
        <SheetHeader><SheetTitle>{worker?.name ?? region?.name ?? t('Unavailable')}</SheetTitle>
          <SheetDescription>{worker ? t('Worker') : region ? t('Worker profiles') : t('No data')}</SheetDescription></SheetHeader>
        <div className={ui.details}>
          {worker ? <WorkerDetail worker={worker}/> : region && <RegionDetail region={region} report={report}/>}
        </div>
      </SheetContent>
    </Sheet>}
  </>
}

export function WorkerInsights() {
  const { t } = useI18n()
  const [revision, setRevision] = useState(0)
  const load = useCallback((signal:AbortSignal)=>applicationRequest<Response>('/api/vbazure/workers' + (revision ? '?refresh=1' : ''), {signal}),[revision])
  const {data,loading,error} = useEvidence(load,revision)
  return <div className={ops.console}>
    <AzureHeader view="workers" asOf={data?.asOf} sourceName={data?.source.name}
      refreshing={loading} onRefresh={()=>setRevision(n=>n+1)}/>
    {error ? <Notice error>{error}</Notice> : data ? <Dashboard key={data.source.id} report={data.data}/> :
      <DataLoading status={t('Loading worker inventory…')}/>}
  </div>
}
