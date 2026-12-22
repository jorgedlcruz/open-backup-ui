'use client'
// Open Backup UI v1.6.0
import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import Link from 'next/link'
import {Activity,Aperture,ArrowUpRight,CalendarDays,Check,ChevronDown,HardDrive,Layers3,ListChecks,Loader2,Star,TrendingUp,Workflow} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {Popover,PopoverContent,PopoverTrigger} from '@/components/ui/popover'
import {lenses,type LensId} from '@/lib/lens/navigation'
import {lensPreviews,type InspectionLensPreview,type DeploymentLensPreview,type LensPreviewGallery} from '@/lib/lens/previews'
import type {ForecastPreview} from '@/lib/lens/forecast-preview'
import {ForecastMiniature} from './forecast-miniature'
import type {OperationsSnapshot} from '@/lib/operations/model'
import {useOptionalLensPreference} from './lens-preferences'
import {DeploymentMiniature,InspectionMiniature} from './inspection-deployment-miniatures'
import {exampleOverview,exampleOperations,exampleCapacity,exampleForecast} from './lens-preview-examples'
import styles from './lens-switcher.module.css'
import {useI18n} from '@/components/providers/i18n-provider'
import {observeJobSourceChanges} from '@/lib/job-builder/source-change'

const icons={overview:Layers3,operations:Activity,capacity:HardDrive,forecast:TrendingUp,deployment:Workflow,'protection-inspection':CalendarDays,'job-inspection':ListChecks}
const color={Success:'var(--ops-chart-success)',Warning:'var(--ops-chart-warning)',Failed:'var(--ops-chart-danger)'}
type Previews=NonNullable<ReturnType<typeof lensPreviews>>
function Empty({children}:{children:React.ReactNode}){return <div className={styles.noData}>{children}</div>}
function OverviewPreview({data}:{data:Previews['overview']}){
  const {t,formatNumber}=useI18n()
  const summary=data.summary,max=Math.max(1,...data.activity.map(b=>b.Success+b.Warning+b.Failed))
  if(!summary)return <Empty>{t("Session history unavailable")}</Empty>
  if(summary.percent===null)return <Empty>{data.partial ? t('No completed protection sessions in the loaded records. Session history is incomplete.') : t('No completed protection runs')}</Empty>
  return <><div className={styles.figure}><strong>{formatNumber(summary.percent/100,{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1})}</strong><small>{t("session success")}</small></div><svg className={styles.activity} viewBox="0 0 180 60" preserveAspectRatio="none" role="img" aria-label={t('{success} successful, {warning} warning and {failed} failed completed sessions',{success:formatNumber(summary.success),warning:formatNumber(summary.warning),failed:formatNumber(summary.failed)})}><line x1="0" x2="180" y1="59" y2="59" stroke="var(--border)"/>{data.activity.map((bucket,index)=>{let y=58;return <g key={index}>{(['Success','Warning','Failed'] as const).map(status=>{const height=bucket[status]/max*52;y-=height;return <rect key={status} x={index*180/data.activity.length+2} y={y} width={180/data.activity.length-5} height={height} rx={1} fill={color[status]}><title>{t(status)}: {formatNumber(bucket[status])}</title></rect>})}</g>})}</svg></>
}
function JobsPreview({data}:{data:Previews['operations']}){
  const {t,formatNumber}=useI18n()
  if(data.attention===null)return <Empty>{t("Job states unavailable")}</Empty>
  const max=Math.max(1,data.failed||0,data.warning||0,data.active||0)
  return <><div className={styles.figure}><strong>{formatNumber(data.attention)}</strong><small>{t("need attention")}</small></div><div className={styles.rows}>{[{label:'Failed',value:data.failed,tone:'var(--ops-chart-danger)'},{label:'Warning',value:data.warning,tone:'var(--ops-chart-warning)'},{label:'Active',value:data.active,tone:'var(--ops-chart-active)'}].map(row=><div key={t(row.label)}><div className={styles.rowLabel}><span>{t(row.label)}</span><span>{row.value===null?'—':formatNumber(row.value)}</span></div><div className={styles.track}><i style={{width:`${(row.value||0)/max*100}%`,background:row.tone}}/></div></div>)}</div></>
}
function CapacityPreview({data}:{data:Pick<Previews['capacity'],'atRisk'|'total'|'rows'>}){
  const {t,formatNumber}=useI18n()
  if(data.atRisk===null)return <Empty>{t("Repository states unavailable")}</Empty>
  if(!data.total)return <Empty>{t("No repositories returned")}</Empty>
  return <><div className={styles.figure}><strong>{formatNumber(data.atRisk)}</strong><small>{t("at risk")}</small></div><div className={styles.rows}>{data.rows.map(row=><div key={row.id} title={`${row.name} · ${t(row.risk)}${row.used===null?` · ${t('Capacity not reported')}`:''}`}><div className={styles.rowLabel}><span>{row.name}</span><span>{row.used===null?'—':formatNumber(row.used/100,{style:'percent',maximumFractionDigits:0})}</span></div><div className={styles.track}><i style={{width:`${row.used??0}%`,background:['Offline','Critical'].includes(row.risk)?'var(--ops-chart-danger)':row.risk==='Healthy'?'var(--ops-chart-success)':'var(--ops-chart-warning)'}}/></div></div>)}</div></>
}
type SwitcherProps = {
  view: LensId
  snapshot: OperationsSnapshot | null
  loading: boolean
  stale: boolean
  inspection?: InspectionLensPreview | null
  deployment?: DeploymentLensPreview | null
  applicationSession?: boolean
}

const applicationRoutes: Partial<Record<LensId, string>> = {
  overview: '/application-console/lens',
  operations: '/application-console/operations',
  capacity: '/application-console/capacity',
}

type GalleryResponse = {preview: ForecastPreview | null; gallery?: LensPreviewGallery}
type CardPreview = {chart: ReactNode; asOf?: string; detail: string; partial?: boolean; previous?: boolean; refreshing?: boolean}

function Gallery({view, snapshot, loading, stale, inspection, deployment, applicationSession, close, selectedLink}: SwitcherProps & {
  close: () => void; selectedLink: React.RefObject<HTMLAnchorElement | null>
}) {
  const {t,formatNumber,formatDate}=useI18n()
  const preference=useOptionalLensPreference()
  const [cached,setCached]=useState<GalleryResponse | null>(null)
  useEffect(()=>{
    if(applicationSession)return
    const controller=new AbortController()
    let pending=false
    const read=async()=>{
      if(pending || document.hidden)return
      pending=true
      try {
        const response=await fetch('/api/vbr/forecast?preview=1',{cache:'no-store',signal:controller.signal})
        if(!response.ok)throw new Error('Preview unavailable')
        const result=await response.json() as GalleryResponse
        if(!controller.signal.aborted)setCached(result)
      } catch {
        if(!controller.signal.aborted)setCached(null)
      } finally {pending=false}
    }
    void read()
    const timer=setInterval(()=>void read(),60_000)
    return ()=>{controller.abort();clearInterval(timer)}
  },[applicationSession])

  const health=useMemo(()=>lensPreviews(snapshot),[snapshot]) ?? cached?.gallery?.health?.data
  const healthTime=snapshot?.fetchedAt ?? cached?.gallery?.health?.asOf
  const range=snapshot?.range ?? cached?.gallery?.health?.range
  const historyWindow=t(range==='7d'?'7 days':range==='30d'?'30 days':'24 hours')
  const forecast=cached?.preview
  const previewFor=(id:LensId):CardPreview=>{
    switch(id){
      case 'overview': {
        const data=health?.overview.summary ? health.overview : null
        return {chart:<OverviewPreview data={data ?? exampleOverview}/>, asOf:data ? healthTime : undefined,
          detail:data?.summary ? t('{count} completed runs · {window}',{count:formatNumber(data.summary.completed),window:historyWindow}) : t('Session outcomes'),
          partial:data?.partial}
      }
      case 'operations': {
        const data=health?.operations.attention != null ? health.operations : null
        return {chart:<JobsPreview data={data ?? exampleOperations}/>, asOf:data ? healthTime : undefined,
          detail:data?.active != null ? t('{count} active · current job state',{count:formatNumber(data.active)}) : t('Jobs needing attention'),
          partial:data?.partial}
      }
      case 'capacity': {
        const data=health?.capacity.total != null ? health.capacity : null
        return {chart:<CapacityPreview data={data ?? exampleCapacity}/>, asOf:data ? healthTime : undefined,
          detail:data?.total != null ? t('{count} of {total} repositories · most urgent first',{count:formatNumber(data.rows.length),total:formatNumber(data.total)}) : t('Repositories'),
          partial:data?.partial}
      }
      case 'forecast':
        return {chart:<ForecastMiniature data={forecast ?? exampleForecast} sample={!forecast}/>, asOf:forecast?.fetchedAt,
          detail:forecast ? forecast.name+' · '+t(forecast.mode==='files'?'Modeled backups only':'Recorded volume usage') : t('Recorded volume usage'),
          partial:forecast?.partial,previous:forecast?.stale,refreshing:forecast?.refreshing}
      case 'deployment': {
        const data=deployment ?? cached?.gallery?.deployment
        return {chart:<DeploymentMiniature data={data ?? null}/>, asOf:data?.asOf, detail:t('Primary bottleneck'),partial:data?.partial,
          previous:view==='deployment' && stale,refreshing:view==='deployment' && loading}
      }
      case 'protection-inspection':
      case 'job-inspection': {
        const jobs=id==='job-inspection'
        const data=inspection && ((inspection.mode==='jobs')===jobs) ? inspection : cached?.gallery?.[jobs?'jobs':'protection']
        const mode=data?.mode ?? (jobs?'jobs':'points')
        return {chart:<InspectionMiniature data={data ?? null} kind={jobs?'jobs':'protection'}/>, asOf:data?.asOf,
          detail:t(mode==='jobs'?'Job sessions':mode==='tasks'?'Workload sessions':'Retained restore points'),partial:data?.partial}
      }
    }
  }

  const defaults=applicationSession ? null : preference
  const available=applicationSession ? lenses.filter(lens=>applicationRoutes[lens.id]) : lenses
  function destination(lens: typeof lenses[number]) {
    if(lens.id===view)return window.location.pathname+window.location.search
    if(applicationSession)return applicationRoutes[lens.id]!
    if(lens.id==='forecast' && forecast)return lens.href+'?repository='+encodeURIComponent(forecast.repositoryId)+'&mode='+forecast.mode
    if(lens.id==='protection-inspection' && cached?.gallery?.protection?.mode==='tasks')return lens.href+'?mode=tasks'
    return lens.href
  }
  return <>
    <div className={styles.heading}>
      <h2><Aperture size={17}/>{t('Choose your Lens')}</h2>
      {snapshot && (loading || stale) && <p>{t(stale?'Previous snapshot · refresh failed':'Refreshing previews…')}</p>}
    </div>
    <nav className={styles.deck} aria-label={t('Choose a Protection Lens')}>
      {available.map(lens=>{
        const Icon=icons[lens.id], selected=view===lens.id, isDefault=defaults?.defaultView===lens.id
        const {chart,asOf,detail,partial,previous,refreshing}=previewFor(lens.id)
        return <article key={lens.id} data-lens={lens.id} className={styles.card+' '+(selected?styles.selected:'')}>
          <Link ref={selected?selectedLink:undefined} href={destination(lens)} prefetch={false} className={styles.open}
            aria-current={selected?'page':undefined} aria-label={t('Open {view} Lens',{view:t(lens.title)})} onClick={close}>
            <div className={styles.titleRow}>
              <span className={styles.icon}><Icon size={17}/></span>
              <div><h3>{t(lens.title)}</h3><p>{t(lens.category)}</p></div>
              <ArrowUpRight size={15} className={styles.arrow}/>
            </div>
            <p className={styles.description}>{t(lens.description)}</p>
            <div className={styles.chartPanel}>
              <small className={styles.sourceLabel} data-sample={asOf?undefined:true}>
                {asOf ? t('Updated {time}',{time:formatDate(asOf,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}) : t('Sample data')}
                {asOf && previous && ' · '+t('Previous cache')}
                {asOf && refreshing && ' · '+t('Refreshing…')}
              </small>
              <div className={styles.preview}>{chart}</div>
            </div>
            <small className={styles.context} title={detail}>{detail}{partial && ' · '+t('Partial snapshot')}</small>
          </Link>
          {(defaults || selected) && <div className={styles.foot}>
            {selected && <span className={styles.current}><Check size={12}/>{t('Viewing')}</span>}
            {defaults && <button className={styles.defaultButton} aria-label={t(isDefault?'{view} is the default view':'Make {view} the default view',{view:t(lens.title)})}
              aria-pressed={isDefault} title={t('Choose the VBR view that opens after sign-in in this browser')}
              disabled={!!defaults.saving || isDefault} onClick={()=>void defaults.save(lens.id)}>
              {defaults.saving===lens.id?<Loader2 size={13} className="animate-spin"/>:<Star size={13}/>}
              {defaults.saving===lens.id?t('Saving…'):isDefault?t('Default view'):t('Make default')}
            </button>}
          </div>}
        </article>
      })}
    </nav>
    {defaults && <p className={styles.footnote}><Star size={11}/>{t('Your default opens when you enter Protection Lens or sign in to VBR. Saved for this browser.')}</p>}
    {defaults?.error && <p role="alert" className={styles.error}>{defaults.error}</p>}
    {defaults?.message && <p role="status" className={styles.message}>{defaults.message}</p>}
  </>
}

export function LensSwitcher(props:SwitcherProps){
  const {t}=useI18n()
  const [open,setOpen]=useState(false)
  useEffect(()=>observeJobSourceChanges(()=>setOpen(false)),[])
  const selectedLink=useRef<HTMLAnchorElement>(null)
  const activeLens=lenses.find(lens=>lens.id===props.view)!
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button variant="outline" size="sm" className={styles.trigger} aria-label={t('Choose your Lens. Current view: {view}',{view:t(activeLens.title)})}>
        <Aperture size={15}/><span className={styles.triggerLabel}>{t('Lens')}</span>{t(activeLens.title)}<ChevronDown size={14} className={styles.chevron}/>
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" sideOffset={10} collisionPadding={12} className={styles.content} aria-label={t('Protection Lens views')}
      onOpenAutoFocus={event=>{event.preventDefault();selectedLink.current?.focus({preventScroll:true})}}>
      {open && <Gallery key={(props.applicationSession?'application:':'vbr:')+(props.snapshot?.sourceName ?? '')} {...props}
        selectedLink={selectedLink} close={()=>setOpen(false)}/>}
    </PopoverContent>
  </Popover>
}
