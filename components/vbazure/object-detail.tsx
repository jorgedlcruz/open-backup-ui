'use client'
// Open Backup UI v1.6.0
import { useCallback, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ArrowLeft, ArrowUpRight, CalendarDays, Clock3, DatabaseBackup, HardDrive, Info, Layers3, RefreshCw, type LucideIcon } from 'lucide-react'
import { DataLoading } from '@/components/ui/data-loading'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Notice, useEvidence } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import { cn } from '@/lib/utils'
import type { AzureObjectDetail, AzureRestorePoint } from '@/lib/vbazure/object-points'
import { actionLabel, pointStatus, policyHref, restoreHref, retainedPointSummary } from '@/lib/vbazure/object-view'
import { updateQuery } from './inventory-table'
import { bytes, hrefFor, number, Protection, stamp, Status } from './presentation'
import { PointHistory } from './object-history'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './object.module.css'

type Response = {source:{id:string;name:string};data:AzureObjectDetail}
function date(value?:string) {
  return value ? new Date(value).toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}) : '—'
}
function age(value:string|undefined, asOf:string) {
  if (!value) return '—'
  const minutes=Math.max(0,Math.floor((Date.parse(asOf)-Date.parse(value))/60_000))
  if (minutes<60) return minutes + ' min'
  if (minutes<1440) return Math.floor(minutes/60) + ' h ' + minutes%60 + ' min'
  return Math.floor(minutes/1440) + ' d ' + Math.floor(minutes/60)%24 + ' h'
}
function Stat({label,icon:Icon,value,note}:{label:string;icon:LucideIcon;value:string;note:ReactNode}) {
  return <div className={cn(ops.metric,ui.metric,styles.stat)}>
    <div className={ops.metricLabel}>{label}<Icon size={17}/></div>
    <div className={ops.metricValue}>{value}</div><p>{note}</p>
  </div>
}

function Summary({detail}:{detail:AzureObjectDetail}) {
  const {object,points,asOf,policies} = detail
  const {retained,byKind,oldest,latest,backupBytes,files,knownFiles,complete} = retainedPointSummary(detail)
  const jobs = policies.filter(p=>object.policyIds.includes(p.id))
  const count = (n:number) => object.pointsComplete ? number(n) : n ? number(n)+'+' : '—'
  const fileNote = !files ? object.pointsComplete ? 'No retained backups' : 'History unavailable'
    : knownFiles < files ? 'Sizes reported for '+number(knownFiles)+' of '+number(files)+' files'
    : !complete ? 'Partial backup history'
    : byKind.Archive ? 'Backup and archive files' : 'Retained backup files only'
  const kinds = (['Snapshot','Backup','Archive','Continuous','Other'] as const).filter(kind=>
    byKind[kind] || (latest?.source==='virtualMachines' && (kind==='Snapshot' || kind==='Backup')))
  return <>
    <div className={ops.metrics}>
      <Stat label="Latest point age" icon={Clock3} value={age(latest?.at,asOf)}
        note={latest ? stamp(latest.at)+' UTC' : 'No retained point reported'}/>
      <Stat label="Restore points" icon={Layers3} value={count(retained)}
        note={retained ? <span className={styles.breakdown}>{kinds.map(kind=>{
          const n = byKind[kind]
          return <button key={kind} type="button" className={styles.kind} data-kind={kind} disabled={!n}
            onClick={()=>updateQuery({kind,date:null,status:null})}>
            <strong>{count(n)}</strong> {kind.toLowerCase()}{n!==1 && kind!=='Continuous' && kind!=='Other' ? 's' : ''}
          </button>
        })}</span> : object.pointsComplete ? 'No retained history' : 'History unavailable'}/>
      <Stat label="Total backup size" icon={DatabaseBackup}
        value={(backupBytes != null && !complete ? '≥ ' : '')+bytes(backupBytes)} note={fileNote}/>
      <Stat label="Source size" icon={HardDrive} value={bytes(object.sizeBytes)}
        note={detail.properties.find(p=>p.label==='VM size')?.value || object.type}/>
    </div>
    <section className={cn(ops.panel,styles.summary)} aria-label="Protection summary">
      <div>
        <h2>Latest point size</h2>
        {latest ? <button type="button" className={ui.headerLink} onClick={()=>updateQuery({point:latest.id,properties:null})}>
          {[bytes(latest.sizeBytes),latest.kind,latest.pointType,latest.tier].filter(Boolean).join(' · ')}<ArrowUpRight size={13}/>
        </button> : <span className={ui.secondary}>No retained points reported.</span>}
        {oldest && <span className={ui.secondary}>Oldest · {date(oldest.at)}</span>}
        {retained < points.length && <button type="button" className={ops.danger} onClick={()=>updateQuery({status:'Corrupted',kind:null,date:null})}>
          {number(points.length-retained)} corrupted
        </button>}
      </div>
      <div><h2>Jobs & policies</h2>
        {jobs.length ? jobs.map(job=><Link key={job.id} className={cn(ui.headerLink,styles.job)} href={policyHref(object.id,job.id)}>
          <Status status={job.status}/>{job.name}<ArrowUpRight size={13}/>
        </Link>) : <span className={ui.secondary}>No current policy association reported.</span>}
      </div>
      <div><h2>Source</h2><p>{object.subscription || 'Subscription not reported'}</p>
        <span className={ui.secondary}>{object.resourceGroup}</span></div>
    </section>
  </>
}

function SourceDetails({detail}:{detail:AzureObjectDetail}) {
  const {object} = detail
  return <dl className={ui.info}>
    <dt>Object type</dt><dd>{object.type}</dd>
    <dt>Region</dt><dd>{object.region || '—'}</dd>
    <dt>Subscription</dt><dd>{object.subscription || '—'}</dd>
    <dt>Resource group</dt><dd>{object.resourceGroup || '—'}</dd>
    <dt>Source size</dt><dd>{bytes(object.sizeBytes)}</dd>
    <dt>Last backup (UTC)</dt><dd>{object.lastBackup ?? '—'}</dd>
    {detail.properties.map(row=><div className={styles.pair} key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}
    <dt>Appliance object ID</dt><dd>{object.resourceId}</dd>
  </dl>
}

function PointDetails({point,detail}:{point:AzureRestorePoint;detail:AzureObjectDetail}) {
  const job = detail.policies.find(policy=>policy.id === point.policyId)
  const action=actionLabel(point)
  const available=action==='Restore' || action==='Retrieve'
  return <>
    <dl className={ui.info}>
      <dt>Created (UTC)</dt><dd>{point.at}</dd>
      <dt>Status</dt><dd>{pointStatus(point)}</dd>
      <dt>Protection</dt><dd><Protection kinds={[point.kind]}/></dd>
      <dt>Point type</dt><dd>{point.pointType || '—'}</dd>
      <dt>Destination</dt><dd>{point.destination || '—'}</dd>
      <dt>Point region</dt><dd>{point.region || '—'}</dd>
      <dt>Point size</dt><dd>{bytes(point.sizeBytes)}</dd>
      {point.latestChainBytes!=null && <><dt>Latest chain size</dt><dd>{bytes(point.latestChainBytes)}</dd></>}
      <dt>Storage tier</dt><dd>{point.tier || '—'}</dd>
      <dt>GFS retention</dt><dd>{point.gfs.join(' · ') || 'No GFS flag'}</dd>
      <dt>Immutable until</dt><dd>{point.immutableTill || 'Not reported'}</dd>
      {point.hasOsDisk!=null && <><dt>OS disk included</dt><dd>{point.hasOsDisk ? 'Yes' : 'No'}</dd></>}
      {point.indexed!=null && <><dt>Indexed</dt><dd>{point.indexed ? 'Yes' : 'No'}</dd></>}
      {point.retrieval && point.retrieval !== 'None' && <><dt>Retrieval status</dt><dd>{point.retrieval}</dd></>}
      {point.retrievedUntil && <><dt>Retrieved until</dt><dd>{point.retrievedUntil}</dd></>}
      <dt>Job or policy</dt><dd>{job ? <Link href={policyHref(detail.object.id,job.id,point.sessionId)}>{job.name}</Link> : 'Unconfirmed'}</dd>
      <dt>Session ID</dt><dd>{point.sessionId || '—'}</dd>
      <dt>Point ID</dt><dd>{point.id}</dd>
    </dl>
    {available ? <Button asChild><Link href={restoreHref(detail.object.id,point.id)} prefetch={false}>
      <DatabaseBackup size={15}/>{action} this point<ArrowUpRight size={15}/>
    </Link></Button> : <Notice>{point.corrupted ? 'Corrupted points cannot be restored.' : point.retrieval==='Retrieving' ?
      'Retrieval is in progress. Refresh this object to check availability.' : 'This recovery type is unavailable in the restore wizard.'}</Notice>}
  </>
}

function Inspector({detail}:{detail:AzureObjectDetail}) {
  const params = useSearchParams()
  const point = params.get('point'), properties = params.get('properties') === '1'
  if (!point && !properties) return null
  const selected = detail.points.find(p=>p.id.toLowerCase() === point?.toLowerCase())
  return <Sheet open onOpenChange={open=>{if(!open) updateQuery({properties:null,point:null},true)}}>
    <SheetContent className={ui.sheet}>
      <SheetHeader><SheetTitle>{properties ? 'Source properties' : 'Restore point details'}</SheetTitle>
        <SheetDescription>{detail.object.name}</SheetDescription></SheetHeader>
      <div className={ui.details}>{properties ? <SourceDetails detail={detail}/> : selected ? <PointDetails point={selected} detail={detail}/> :
        <Notice>This point is outside the retained history returned by the appliance.</Notice>}</div>
    </SheetContent>
  </Sheet>
}

export function ProtectedObject({id}:{id:string}) {
  const [revision,setRevision] = useState(0)
  const load = useCallback(async(signal:AbortSignal)=>{
    let refresh = revision > 0
    while (true) {
      signal.throwIfAborted()
      const result = await applicationRequest<Response | {pending:true}>('/api/vbazure/objects/' + encodeURIComponent(id) + (refresh ? '?refresh=1' : ''),{signal})
      if (!('pending' in result)) return result
      refresh = false
      await new Promise(resolve=>setTimeout(resolve,1000))
    }
  },[id,revision])
  const {data,loading,error}=useEvidence(load,revision)
  const detail=error ? undefined : data?.data
  const item=detail?.object
  return <div className={ops.console}>
    <Link className={cn(ui.headerLink,styles.back)} href="/vbazure/objects"><ArrowLeft size={14}/>Protected objects</Link>
    <header className={ops.header}>
      <div><h1>{item?.name || 'Protected object'}</h1>{item && <p className={ui.source}>
        <span>{item.type}</span>{item.region && <b>{item.region}</b>}{data?.source.name}
        <time dateTime={detail?.asOf}>Updated {stamp(detail?.asOf)} UTC</time>
      </p>}</div>
      <div className={ops.headerControls}>
        {item && <>
          <Button size="sm" variant="outline" onClick={()=>updateQuery({properties:'1',point:null})}><Info size={14}/>Properties</Button>
          <Button size="sm" variant="outline" asChild><Link href={hrefFor('atlas',{object:item.id,days:'30'})}><CalendarDays size={14}/>Object Atlas</Link></Button>
        </>}
        <Button size="sm" variant="outline" onClick={()=>setRevision(r=>r+1)} disabled={loading}><RefreshCw size={14} className={loading ? 'animate-spin' : undefined}/>Refresh</Button>
      </div>
    </header>
    {error ? <Notice error>{error}</Notice> : !detail ? <DataLoading status="Reading retained Azure restore points…"/> :
      <>
        {!!detail.warnings.length && <Notice>{detail.warnings.join(' ')}</Notice>}
        <Summary detail={detail}/>
        <PointHistory key={data?.source.id} detail={detail}/>
        <Inspector detail={detail}/>
      </>}
  </div>
}
