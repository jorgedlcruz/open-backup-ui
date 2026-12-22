'use client'
// Open Backup UI v1.6.0
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import { useCallback, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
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
import { hrefFor, Protection, Status, useAzureFormats } from './presentation'
import { PointHistory } from './object-history'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './object.module.css'

type Response = {source:{id:string;name:string};data:AzureObjectDetail}
function date(value:string, locale:string) {
  return value ? new Date(value).toLocaleDateString(locale,{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'}) : '—'
}
function age(value:string|undefined, asOf:string, locale:string) {
  if (!value) return '—'
  const minutes=Math.max(0,Math.floor((Date.parse(asOf)-Date.parse(value))/60_000))
  const unit = (n:number, unit:string) => n.toLocaleString(locale,{style:'unit',unit,unitDisplay:'short'})
  if (minutes<60) return unit(minutes,'minute')
  if (minutes<1440) return unit(Math.floor(minutes/60),'hour')+' '+unit(minutes%60,'minute')
  return unit(Math.floor(minutes/1440),'day')+' '+unit(Math.floor(minutes/60)%24,'hour')
}
function Stat({label,icon:Icon,value,note}:{label:string;icon:LucideIcon;value:string;note:ReactNode}) {
  return <div className={cn(ops.metric,ui.metric,styles.stat)}>
    <div className={ops.metricLabel}>{label}<Icon size={17}/></div>
    <div className={ops.metricValue}>{value}</div><p>{note}</p>
  </div>
}

function Summary({detail}:{detail:AzureObjectDetail}) {
  const { bytes, number, stamp } = useAzureFormats()
  const { t, locale } = useI18n()
  const {object,points,asOf,policies} = detail
  const {retained,byKind,oldest,latest,backupBytes,files,knownFiles,complete} = retainedPointSummary(detail)
  const jobs = policies.filter(p=>object.policyIds.includes(p.id))
  const count = (n:number) => object.pointsComplete ? number(n) : n ? number(n)+'+' : '—'
  const fileNote = !files ? object.pointsComplete ? t('No retained backups') : t('History unavailable')
    : knownFiles < files ? t('File sizes available')+' · '+number(knownFiles)+' / '+number(files)
    : !complete ? t('Partial backup history')
    : byKind.Archive ? t('Backup and archive files') : t('Retained backup files only')
  const kinds = (['Snapshot','Backup','Archive','Continuous','Other'] as const).filter(kind=>
    byKind[kind] || (latest?.source==='virtualMachines' && (kind==='Snapshot' || kind==='Backup')))
  return <>
    <div className={ops.metrics}>
      <Stat label={t('Latest point age')} icon={Clock3} value={age(latest?.at,asOf,locale)}
        note={latest ? stamp(latest.at)+' UTC' : t('No restore points reported')}/>
      <Stat label={t('Restore points')} icon={Layers3} value={count(retained)}
        note={retained ? <span className={styles.breakdown}>{kinds.map(kind=>{
          const n = byKind[kind]
          return <button key={kind} type="button" className={styles.kind} data-kind={kind} disabled={!n}
            onClick={()=>updateQuery({kind,date:null,status:null})}>
            <strong>{count(n)}</strong> {n===1 ? t(kind) : kind==='Snapshot' ? t('Snapshots')
              : kind==='Backup' ? t('Backups') : kind==='Archive' ? t('Archives') : t(kind)}
          </button>
        })}</span> : object.pointsComplete ? t('No retained points') : t('History unavailable')}/>
      <Stat label={t('Total Backup Size')} icon={DatabaseBackup}
        value={(backupBytes != null && !complete ? '≥ ' : '')+bytes(backupBytes)} note={fileNote}/>
      <Stat label={t('Source size')} icon={HardDrive} value={bytes(object.sizeBytes)}
        note={detail.properties.find(p=>p.label==='VM size')?.value || t(object.type)}/>
    </div>
    <section className={cn(ops.panel,styles.summary)} aria-label={t('Protection summary')}>
      <div>
        <h2>{t('Latest point size')}</h2>
        {latest ? <button type="button" className={ui.headerLink} onClick={()=>updateQuery({point:latest.id,properties:null})}>
          {[bytes(latest.sizeBytes),t(latest.kind),latest.pointType && t(latest.pointType),latest.tier && t(latest.tier)].filter(Boolean).join(' · ')}<ArrowUpRight size={13}/>
        </button> : <span className={ui.secondary}>{t('No restore points reported')}</span>}
        {oldest && <span className={ui.secondary}>{t('Oldest')} · {date(oldest.at,locale)}</span>}
        {retained < points.length && <button type="button" className={ops.danger} onClick={()=>updateQuery({status:'Corrupted',kind:null,date:null})}>
          {t('Corrupted')} · {number(points.length-retained)}
        </button>}
      </div>
      <div><h2>{t('Jobs & policies')}</h2>
        {jobs.length ? jobs.map(job=><Link key={job.id} className={cn(ui.headerLink,styles.job)} href={policyHref(object.id,job.id)}>
          <Status status={job.status}/>{job.name}<ArrowUpRight size={13}/>
        </Link>) : <span className={ui.secondary}>{t('No current policy association reported.')}</span>}
      </div>
      <div><h2>{t('Source')}</h2><p>{object.subscription || t('Subscription not reported')}</p>
        <span className={ui.secondary}>{object.resourceGroup}</span></div>
    </section>
  </>
}

function SourceDetails({detail}:{detail:AzureObjectDetail}) {
  const { bytes } = useAzureFormats()
  const { t } = useI18n()
  const {object} = detail
  return <dl className={ui.info}>
    <dt>{t('Object type')}</dt><dd>{t(object.type)}</dd>
    <dt>{t('Region')}</dt><dd>{object.region || '—'}</dd>
    <dt>{t('Subscription')}</dt><dd>{object.subscription || '—'}</dd>
    <dt>{t('Resource group')}</dt><dd>{object.resourceGroup || '—'}</dd>
    <dt>{t('Source size')}</dt><dd>{bytes(object.sizeBytes)}</dd>
    <dt>{t('Last backup (UTC)')}</dt><dd>{object.lastBackup ?? '—'}</dd>
    {detail.properties.map(row=><div className={styles.pair} key={row.label}><dt>{t(row.label)}</dt><dd>{row.value}</dd></div>)}
    <dt>{t('Appliance object ID')}</dt><dd>{object.resourceId}</dd>
  </dl>
}

function PointDetails({point,detail}:{point:AzureRestorePoint;detail:AzureObjectDetail}) {
  const { bytes } = useAzureFormats()
  const { t } = useI18n()
  const job = detail.policies.find(policy=>policy.id === point.policyId)
  const action=actionLabel(point)
  const available=action==='Restore' || action==='Retrieve'
  return <>
    <dl className={ui.info}>
      <dt>{t('Created (UTC)')}</dt><dd>{point.at}</dd>
      <dt>{t('Status')}</dt><dd>{t(pointStatus(point))}</dd>
      <dt>{t('Protection')}</dt><dd><Protection kinds={[point.kind]}/></dd>
      <dt>{t('Point type')}</dt><dd>{t(point.pointType || '—')}</dd>
      <dt>{t('Destination')}</dt><dd>{point.destination || '—'}</dd>
      <dt>{t('Point region')}</dt><dd>{point.region || '—'}</dd>
      <dt>{t('Point size')}</dt><dd>{bytes(point.sizeBytes)}</dd>
      {point.latestChainBytes!=null && <><dt>{t('Latest chain size')}</dt><dd>{bytes(point.latestChainBytes)}</dd></>}
      <dt>{t('Storage tier')}</dt><dd>{t(point.tier || '—')}</dd>
      <dt>{t('GFS retention')}</dt><dd>{point.gfs.map(flag=>t(flag)).join(' · ') || t('No GFS flag')}</dd>
      <dt>{t('Immutable until')}</dt><dd>{point.immutableTill || t('Not reported')}</dd>
      {point.hasOsDisk!=null && <><dt>{t('OS disk included')}</dt><dd>{point.hasOsDisk ? t('Yes') : t('No')}</dd></>}
      {point.indexed!=null && <><dt>{t('Indexed')}</dt><dd>{point.indexed ? t('Yes') : t('No')}</dd></>}
      {point.retrieval && point.retrieval !== 'None' && <><dt>{t('Retrieval status')}</dt><dd>{t(point.retrieval)}</dd></>}
      {point.retrievedUntil && <><dt>{t('Retrieved until')}</dt><dd>{point.retrievedUntil}</dd></>}
      <dt>{t('Job or policy')}</dt><dd>{job ? <Link href={policyHref(detail.object.id,job.id,point.sessionId)}>{job.name}</Link> : t('Unconfirmed')}</dd>
      <dt>{t('Session ID')}</dt><dd>{point.sessionId || '—'}</dd>
      <dt>{t('Point ID')}</dt><dd>{point.id}</dd>
    </dl>
    {available ? <Button asChild><Link href={restoreHref(detail.object.id,point.id)} prefetch={false}>
      <DatabaseBackup size={15}/>{t(action)}<ArrowUpRight size={15}/>
    </Link></Button> : <Notice>{point.corrupted ? t('Corrupted points cannot be restored.') : point.retrieval==='Retrieving' ?
      t('Retrieval is in progress. Refresh this object to check availability.') : t('This recovery type is unavailable in the restore wizard.')}</Notice>}
  </>
}

function Inspector({detail}:{detail:AzureObjectDetail}) {
  const { t } = useI18n()
  const params = useSearchParams()
  const point = params.get('point'), properties = params.get('properties') === '1'
  if (!point && !properties) return null
  const selected = detail.points.find(p=>p.id.toLowerCase() === point?.toLowerCase())
  return <Sheet open onOpenChange={open=>{if(!open) updateQuery({properties:null,point:null},true)}}>
    <SheetContent className={ui.sheet}>
      <SheetHeader><SheetTitle>{properties ? t('Source properties') : t('Restore-point details')}</SheetTitle>
        <SheetDescription>{detail.object.name}</SheetDescription></SheetHeader>
      <div className={ui.details}>{properties ? <SourceDetails detail={detail}/> : selected ? <PointDetails point={selected} detail={detail}/> :
        <Notice>{t('This point is outside the retained history returned by the appliance.')}</Notice>}</div>
    </SheetContent>
  </Sheet>
}

export function ProtectedObject({id}:{id:string}) {
  const { stamp } = useAzureFormats()
  const { t } = useI18n()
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
    <Link className={cn(ui.headerLink,styles.back)} href="/vbazure/objects"><ArrowLeft size={14}/>{t('Protected objects')}</Link>
    <header className={ops.header}>
      <div><h1>{item?.name || t('Protected object')}</h1>{item && <p className={ui.source}>
        <span>{t(item.type)}</span>{item.region && <b>{item.region}</b>}{data?.source.name}
        <time dateTime={detail?.asOf}>{t('Updated {date}',{date:stamp(detail?.asOf)+' UTC'})}</time>
      </p>}</div>
      <div className={ops.headerControls}>
        {item && <>
          <Button size="sm" variant="outline" onClick={()=>updateQuery({properties:'1',point:null})}><Info size={14}/>{t('Properties')}</Button>
          <Button size="sm" variant="outline" asChild><Link href={hrefFor('atlas',{object:item.id,days:'30'})}><CalendarDays size={14}/>{t('Object Atlas')}</Link></Button>
        </>}
        <Button size="sm" variant="outline" onClick={()=>setRevision(r=>r+1)} disabled={loading}><RefreshCw size={14} className={loading ? 'animate-spin' : undefined}/>{t('Refresh')}</Button>
      </div>
    </header>
    {error ? <Notice error>{azureMessage(t, error)}</Notice> : !detail ? <DataLoading status={t('Reading retained Azure restore points…')}/> :
      <>
        {!!detail.warnings.length && <Notice>{detail.warnings.map(message=>t(message)).join(' ')}</Notice>}
        <Summary detail={detail}/>
        <PointHistory key={data?.source.id} detail={detail}/>
        <Inspector detail={detail}/>
      </>}
  </div>
}
