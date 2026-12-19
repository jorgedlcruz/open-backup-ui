'use client'
// Open Backup UI v1.6.0
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ArrowUpRight, ChevronRight, Clock3, Cpu, Database, Gauge, MapPin, Server, Timer, type LucideIcon } from 'lucide-react'
import { Empty, Notice, Panel, useEvidence } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { applicationRequest } from '@/lib/api/application-request'
import { cn } from '@/lib/utils'
import { workerDuration, type AzureWorker, type WorkerRegion, type WorkerReport } from '@/lib/vbazure/workers'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { hrefFor, number } from './presentation'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './worker.module.css'

type Response = {source: {id: string; name: string}; data: WorkerReport; asOf: string}

const names: Record<string,string> = {NoIssues:'No issues', PendingRemoval:'Pending removal'}
function State({state}: {state:string}) {
  const tone = ['Optimized', 'NoIssues', 'Idle'].includes(state) ? ops.success
    : ['Throttled', 'Exceeded', 'Recovering'].includes(state) ? ops.warning
    : ['Busy', 'Creating', 'Starting'].includes(state) ? ops.active : ops.neutral
  return <span className={cn(ops.badge, tone)}><i className={ops.dot}/>{names[state] ?? (state || 'Not reported')}</span>
}

function Stat({label, icon:Icon, value, detail}:{label:string; icon:LucideIcon; value:string; detail:string}) {
  return <div className={cn(ops.metric, ui.metric, styles.stat)}>
    <div className={ops.metricLabel}>{label}<Icon size={17}/></div>
    <strong className={ops.metricValue}>{value}</strong><p>{detail}</p>
  </div>
}

function countLabel(n:number, complete:boolean) {
  return complete ? number(n) : n > 0 ? number(n) + '+' : '—'
}

function Statistics({report}:{report:WorkerReport}) {
  const {statistics:s, workers, regions, complete} = report
  const profileCount = regions.filter(region=>region.profile).length
  const networks = regions.reduce((sum,region)=>sum + region.networks.length, 0)
  return <div className={ops.metrics}>
    <Stat label="Worker inventory" icon={Server} value={countLabel(workers.length, complete.workers)}
      detail={s.running == null ? 'Running count unavailable' : number(s.running) + ' running in appliance statistics'}/>
    <Stat label="Regional profiles" icon={MapPin} value={countLabel(profileCount, complete.profiles)}
      detail={countLabel(networks, complete.networks) + ' network configurations'}/>
    <Stat label="Workers used" icon={Gauge} value={number(s.used)}
      detail={number(s.deployed) + ' deployed · last 24 hours'}/>
    <Stat label="Total cycle time" icon={Timer} value={workerDuration(s.cycleMs)}
      detail="Worker setup and teardown · last 24 hours"/>
  </div>
}

function showRegion(id:string) { updateQuery({location:id,worker:null}) }
function showWorker(id:string) { updateQuery({worker:id,location:null}) }

function Regions({report}:{report:WorkerReport}) {
  const {regions,complete} = report
  const scale = Math.max(1, ...regions.map(r=>r.profile?.max ?? 0))
  return <Panel title="Regional capacity" action={<span className={ops.smallTag}>Worker profiles</span>}>
    {!regions.length ? <Empty>No regional settings reported.</Empty> :
      <div className={styles.regions}>
        <div className={cn(styles.regionRow, styles.head)}>
          <span>Region</span><span>Configured range</span><span>Min / max</span><span>Listed</span>
        </div>
        {regions.map(region=>{
          const {min,max} = region.profile ?? {}
          const modes = [...new Set(region.networks.map(n=>n.mode).filter(Boolean))]
          return <button key={region.id} type="button" className={styles.regionRow} onClick={()=>showRegion(region.id)}>
            <span><strong>{region.name}</strong><small>{modes.length ? modes.join(' · ') + ' network' : 'Network not reported'}</small></span>
            <span className={styles.track} aria-hidden="true">
              {max !== undefined && <i style={{width:(max / scale * 100) + '%'}}>
                {max > 0 && min !== undefined && <b style={{width:Math.min(min / max * 100, 100) + '%'}}/>}
              </i>}
            </span>
            <span>{number(min)} / {number(max)}</span>
            <span>{countLabel(region.workers.length,complete.workers)}</span>
            <ChevronRight size={14} />
          </button>
        })}
        <div className={styles.legend}><span>Minimum kept</span><span>Additional capacity</span></div>
      </div>}
  </Panel>
}

function Bottlenecks({report}:{report:WorkerReport}) {
  const {wait, quota, storage, regions} = report
  function location(name:string) {
    const region = name && regions.find(r=>r.name.toLowerCase() === name.toLowerCase())
    return region ? <button type="button" className={ui.headerLink} onClick={()=>showRegion(region.id)}>{name}<ArrowUpRight size={13}/></button> : name
  }
  return <Panel title="Bottlenecks" action={<span className={ui.line}>Worker wait <State state={wait.state}/></span>}>
    <div className={styles.signals}>
      <div className={styles.wait}>
        <div><span><Clock3 size={14}/>Average wait</span><strong>{workerDuration(wait.averageMs)}</strong></div>
        <div><span>Peak wait {location(wait.region)}</span><strong>{workerDuration(wait.peakMs)}</strong></div>
      </div>
      {wait.state === 'Exceeded' && <p>Review the maximum worker count and VM sizes in the peak region.</p>}
      <div className={styles.signal}><Cpu size={16}/><span>vCPU quota</span>{location(quota.region)}<State state={quota.state}/></div>
      {quota.state === 'Exceeded' && <p>Check the regional vCPU limit for the configured VM families.</p>}
      <div className={styles.signal}><Database size={16}/><span>Storage account</span>{location(storage.region)}<State state={storage.state}/></div>
      {storage.state === 'Throttled' && <p>Check request limits and throughput{storage.account ? ' for ' + storage.account : ''}.</p>}
    </div>
  </Panel>
}

function Workers({report}:{report:WorkerReport}) {
  return <InventoryTable name="workers" rows={report.workers} title="Worker inventory"
    subtitle="Select a worker to inspect its VM and network, or a region to review its profile."
    placeholder="Search workers, hosts, sizes or networks"
    search={w=>[w.name,w.host,w.id,w.size,w.region,w.network,w.subnet,w.status,w.profile]}
    fields={[
      {key:'region',label:'Region',values:w=>[w.region]},
      {key:'status',label:'Status',values:w=>[w.status],display:state=>names[state] ?? state},
      {key:'profile',label:'Profile',values:w=>[w.profile]},
      {key:'size',label:'VM size',values:w=>[w.size]},
      {key:'network',label:'Virtual network',values:w=>[w.network]},
    ]}
    columns={[
      {id:'name',label:'Worker',value:w=>w.name,render:w=><><button type="button" className={ui.titleLink} onClick={()=>showWorker(w.id)}>{w.name}</button>
        {w.host && <span className={ui.secondary}>{w.host}</span>}</>},
      {id:'status',label:'Status',value:w=>w.status,render:w=><State state={w.status}/>},
      {id:'region',label:'Region',value:w=>w.region,render:w=>w.regionId ?
        <button type="button" className={ui.headerLink} onClick={()=>showRegion(w.regionId)}>{w.region}<ArrowUpRight size={13}/></button> : '—'},
      {id:'profile',label:'Profile',value:w=>w.profile || '—'},
      {id:'size',label:'VM size',value:w=>w.size || '—'},
      {id:'network',label:'Virtual network',value:w=>w.network || '—'},
      {id:'subnet',label:'Subnet',value:w=>w.subnet || '—'},
    ]}/>
}

function RegionDetail({region,report}:{region:WorkerRegion;report:WorkerReport}) {
  const {profile} = region
  const members = report.workers.filter(item=>item.regionId === region.id)
  return <>
    <dl className={ui.info}>
      <dt>Minimum kept</dt><dd>{number(profile?.min)}</dd>
      <dt>Maximum simultaneous</dt><dd>{number(profile?.max)}</dd>
      {profile?.sizes.map(({tier,size})=><div className={styles.pair} key={tier}><dt>{tier} VM</dt><dd>{size}</dd></div>)}
    </dl>
    <section>
      <h3>Workers in this region</h3>
      {members.length ? members.map(worker=><button type="button" key={worker.id} className={cn(ui.record,styles.member)} onClick={()=>showWorker(worker.id)}>
        <strong className={ui.titleLink}>{worker.name}</strong><State state={worker.status}/>
      </button>) : <p className={ui.secondary}>{report.complete.workers ? 'No instances currently listed.' : 'The worker list is incomplete.'}</p>}
    </section>
    <section><h3>Network configurations</h3>
      {region.networks.length ? region.networks.map((network,i)=>
        <dl key={i} className={cn(ui.info, styles.network)}>
          <dt>Configuration</dt><dd>{network.mode||'—'}</dd>
          <dt>Subscription</dt><dd>{network.subscription||'—'}</dd>
          <dt>Resource group</dt><dd>{network.resourceGroup||'—'}</dd>
          <dt>Virtual network</dt><dd>{network.name||'—'}</dd>
          <dt>Subnet</dt><dd>{network.subnet||'—'}</dd>
          <dt>Security group</dt><dd>{network.securityGroup||'—'}</dd>
          <dt>File recovery IPs</dt><dd>{network.privateOnly == null ? '—' : network.privateOnly ? 'Private only' : 'Public IP allowed'}</dd>
        </dl>) : <p className={ui.secondary}>No network settings reported for this region.</p>}
    </section>
    <div className={ui.tags}>
      <Link className={ui.headerLink} href={hrefFor('objects',{region:region.name})}>Protected objects<ArrowUpRight size={14}/></Link>
      <Link className={ui.headerLink} href={hrefFor('jobs',{region:region.name})}>Jobs & policies<ArrowUpRight size={14}/></Link>
      <Link className={ui.headerLink} href={hrefFor('sessions',{region:region.name})}>Sessions<ArrowUpRight size={14}/></Link>
    </div>
  </>
}

function WorkerDetail({worker}:{worker:AzureWorker}) {
  return <dl className={ui.info}>
    <dt>Status</dt><dd><State state={worker.status}/></dd>
    <dt>Region</dt><dd>{worker.regionId ? <button type="button" className={ui.headerLink} onClick={()=>showRegion(worker.regionId)}>{worker.region}<ArrowUpRight size={13}/></button> : '—'}</dd>
    <dt>Availability zone</dt><dd>{worker.zone || '—'}</dd>
    <dt>VM size</dt><dd>{worker.size || '—'}</dd>
    <dt>Profile</dt><dd>{worker.profile || '—'}</dd>
    <dt>Host</dt><dd>{worker.host || '—'}</dd>
    <dt>Network</dt><dd>{worker.network || '—'}</dd>
    <dt>Subnet</dt><dd>{worker.subnet || '—'}</dd>
    <dt>Resource ID</dt><dd>{worker.id}</dd>
  </dl>
}

function Dashboard({report}:{report:WorkerReport}) {
  const query = useSearchParams()
  const workerId = query.get('worker'), location = query.get('location')
  const worker = report.workers.find(w=>w.id===workerId)
  const region = report.regions.find(r=>r.id===location)
  return <>
    {!!report.warnings.length && <Notice>{report.warnings.join(' ')}</Notice>}
    <Statistics report={report}/>
    <div className={styles.panels}>
      <Regions report={report}/>
      <Bottlenecks report={report}/>
    </div>
    <Workers report={report}/>
    {(workerId || location) && <Sheet open onOpenChange={open=>{if(!open) updateQuery({worker:null, location:null},true)}}>
      <SheetContent className={ui.sheet}>
        <SheetHeader><SheetTitle>{worker?.name ?? region?.name ?? 'Record unavailable'}</SheetTitle>
          <SheetDescription>{worker ? 'Worker instance' : region ? 'Regional worker profile' : 'This record is outside the current appliance snapshot.'}</SheetDescription></SheetHeader>
        <div className={ui.details}>
          {worker ? <WorkerDetail worker={worker}/> : region && <RegionDetail region={region} report={report}/>}
        </div>
      </SheetContent>
    </Sheet>}
  </>
}

export function WorkerInsights() {
  const [revision, setRevision] = useState(0)
  const load = useCallback((signal:AbortSignal)=>applicationRequest<Response>('/api/vbazure/workers' + (revision ? '?refresh=1' : ''), {signal}),[revision])
  const {data,loading,error} = useEvidence(load,revision)
  return <div className={ops.console}>
    <AzureHeader view="workers" asOf={data?.asOf} sourceName={data?.source.name}
      refreshing={loading} onRefresh={()=>setRevision(n=>n+1)}/>
    {error ? <Notice error>{error}</Notice> : data ? <Dashboard key={data.source.id} report={data.data}/> :
      <DataLoading status="Loading Azure workers…"/>}
  </div>
}
