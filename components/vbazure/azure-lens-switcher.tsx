'use client'
// Open Backup UI v1.6.0
import { useRef, useState, type RefObject } from 'react'
import Link from 'next/link'
import { Aperture, ArrowUpRight, Check, ChevronDown, Loader2, Star } from 'lucide-react'
import { useAzureLensPreference } from '@/components/lens/lens-preferences'
import { useEvidence } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { applicationRequest } from '@/lib/api/application-request'
import { azureLenses, azureWorkspaces, type AzureLens, type AzureView } from '@/lib/vbazure/navigation'
import type { AzureLensPreviews, AzureLensSamples } from '@/lib/vbazure/lens-previews'
import paths from '@/components/one-alarms/world-paths.json'
import styles from '@/components/lens/lens-switcher.module.css'
import ui from './azure-lens-switcher.module.css'

const success = 'var(--ops-chart-success)', active = 'var(--ops-chart-active)'
const warning = 'var(--ops-chart-warning)', danger = 'var(--ops-chart-danger)'
const colors = [success, warning, danger, active, 'var(--muted-foreground)']
const samples: AzureLensSamples = {
  overview:{ sessions:92, days:[[8,1],[12,0,1],[10,2],[16],[11,1],[13,2],[14,0,0,1]] },
  atlas:{objects:24, rows:[
    ['retained','retained','retained','empty','retained','retained','retained'],
    ['retained','retained','failed','retained','retained','retained','retained'],
    ['empty','retained','empty','retained','empty','retained','retained'],
  ]},
  sla:{met:47, missed:3, days:7},
  readiness:{ready:18, stale:3, missing:1, review:2},
  costs:{total:842, currency:'USD', points:[
    {x:202,y:104,total:306}, {x:360,y:76,total:228}, {x:380,y:77,total:84},
    {x:568,y:177,total:130}, {x:662,y:248,total:94},
  ]},
  workers:{total:12, running:4, used:9, deployed:6},
}

function Figure({value, label}:{value:string; label:string}) {
  return <div className={styles.figure+' '+ui.figure}><strong title={value}>{value}</strong><small>{label}</small></div>
}

function Bars({rows}:{rows:[string, number | undefined, string][]}) {
  const {formatNumber}=useI18n()
  const max=Math.max(1,...rows.map(([,value])=>value ?? 0))
  return <div className={styles.rows}>{rows.map(([label,value,color])=>
    <div key={label}>
      <div className={styles.rowLabel}><span title={label}>{label}</span><span>{value == null ? '—' : formatNumber(value)}</span></div>
      <div className={styles.track}><i style={{width:(value ?? 0)/max*100+'%',background:color}}/></div>
    </div>)}</div>
}

function Miniature({id, data}:{id:AzureLens; data:AzureLensPreviews}) {
  const {t,formatNumber:n}=useI18n()
  switch (id) {
    case 'overview': {
      const {sessions,days}=data.overview ?? samples.overview
      const max=Math.max(1,...days.map(day=>day.reduce((sum,count)=>sum+count,0)))
      return <>
        <Figure value={n(sessions)} label={t('Sessions')}/>
        <svg className={styles.activity} viewBox="0 0 154 60" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 59H154" stroke="var(--border)"/>
          {days.map((day,i)=>{
            let top=58
            return <g key={i}>{day.map((count,j)=>{
              const height=count/max*54
              top-=height
              return <rect key={j} x={i*22+3} width={16} y={top} height={height} rx={1.5} fill={colors[j]}/>
            })}</g>
          })}
        </svg>
      </>
    }
    case 'atlas': {
      const {objects,rows}=data.atlas ?? samples.atlas
      return <>
        <Figure value={n(objects)} label={t('Protected objects')}/>
        <div className={ui.tiles} aria-hidden="true">{rows.flat().map((state,i)=>
          <span key={i} data-state={state}>{state==='retained'?'✓':state==='failed'?'×':state==='unknown'?'?':'–'}</span>)}</div>
      </>
    }
    case 'sla': {
      const {met,missed}=data.sla ?? samples.sla
      const ratio=met+missed ? met/(met+missed) : null
      return <>
        <Figure value={ratio==null?'—':n(ratio,{style:'percent',maximumFractionDigits:1})} label={t('Periods within SLA')}/>
        <svg className={ui.ring} viewBox="0 0 60 60" fill="none" strokeWidth={7} aria-hidden="true">
          <circle cx={30} cy={30} r={23} stroke={ratio==null?'var(--border)':danger}/>
          <circle cx={30} cy={30} r={23} pathLength={100} strokeDasharray={(ratio ?? 0)*100+' 100'}
            transform="rotate(-90 30 30)" stroke={success}/>
        </svg>
        <Bars rows={[[t('Met SLA'),met,success],[t('Missed periods'),missed,danger]]}/>
      </>
    }
    case 'readiness': {
      const {ready,stale,missing,review}=data.readiness ?? samples.readiness
      return <>
        <Figure value={n(ready)} label={t('Within target')}/>
        <Bars rows={[[t('Past target'),stale,warning],[t('No usable point'),missing,danger],[t('Needs review'),review,active]]}/>
      </>
    }
    case 'costs': {
      const {currency,total,points}=data.costs ?? samples.costs
      return <>
        <Figure value={n(total,{notation:'compact',maximumFractionDigits:2})} label={currency}/>
        <svg className={styles.activity} viewBox="0 0 720 300" aria-hidden="true">
          <g fill="color-mix(in srgb, var(--primary) 68%, var(--foreground))" opacity=".36">{paths.map((d,i)=><path key={i} d={d}/>)}</g>
          {points.map(({x,y,total:amount},i)=><circle key={i} cx={x} cy={y} r={10+Math.sqrt(amount/(total||1))*16}
            fill="var(--ops-active)" stroke="var(--popover)" strokeWidth={4}/>)}
        </svg>
      </>
    }
    case 'workers': {
      const {total,running,used,deployed}=data.workers ?? samples.workers
      return <>
        <Figure value={total==null?'—':n(total)} label={t('Workers')}/>
        <Bars rows={[[t('Running'),running,success],[t('Workers used'),used,active],[t('Deployed'),deployed,warning]]}/>
      </>
    }
  }
}

const load = (signal:AbortSignal) => applicationRequest<{data:AzureLensPreviews}>('/api/vbazure?view=previews',{signal})

function Gallery({view,close,focusLink}:{
  view:AzureView; close:()=>void; focusLink:RefObject<HTMLAnchorElement|null>
}) {
  const {t,formatDate}=useI18n()
  const preference=useAzureLensPreference()
  const {data:response,loading}=useEvidence(load,0)
  const data=response?.data ?? {}
  const activeLens=azureLenses.find(lens=>lens.id===view)
  const context={
    overview:t('7 days'), atlas:t('Retained points by day · 7 days, UTC'),
    sla:t(data.sla?.days===30?'30 days':'7 days'), readiness:t('24 hours'),
    costs:t('Monthly estimate'), workers:t('Last 24 hours'),
  }
  function destination(id:AzureView, href:string) {
    if (id===view) return window.location.pathname+window.location.search
    return id==='sla' && data.sla?.days===30 ? href+'?days=30' : href
  }
  return <>
    <div className={styles.heading}>
      <h2><Aperture size={17}/>{t('Choose your Lens')}</h2>
      {preference?.error ? <p role="alert" className={styles.error}>{preference.error}</p>
        : preference?.message ? <p role="status">{preference.message}</p>
        : loading ? <p role="status">{t('Refreshing previews…')}</p>
        : <p>{t('Your default opens when you enter Azure Lens or sign in to Azure in this browser.')}</p>}
    </div>
    <nav className={styles.deck} aria-label={t('Azure Lens')}>
      {azureLenses.map(({id,title,href,detail,icon:Icon})=>{
        const selected=id===view, preview=data[id]
        const isDefault=preference?.defaultView===id
        return <article key={id} data-lens={id} className={styles.card+' '+ui.card+(selected?' '+styles.selected:'')}>
          <Link href={destination(id,href)} prefetch={false}
            ref={id===(activeLens?.id ?? 'overview')?focusLink:undefined} onClick={close}
            className={styles.open} aria-current={selected?'page':undefined}>
            <div className={styles.titleRow}>
              <span className={styles.icon}><Icon size={17}/></span>
              <h3>{t(title)}</h3>
              {selected ? <span className={styles.current+' '+ui.viewing}><Check size={13}/>{t('Viewing')}</span>
                : <ArrowUpRight size={15} className={styles.arrow}/>}
            </div>
            <p className={styles.description}>{t(detail)}</p>
            <div className={styles.chartPanel}>
              <small className={styles.sourceLabel} data-sample={!preview}>
                {preview?t('Updated')+' '+formatDate(preview.asOf,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'})+' UTC':t('Sample data')}
                {preview?.partial && ' · '+t('Partial snapshot')}
              </small>
              <div className={styles.preview+' '+ui.chart}><Miniature id={id} data={data}/></div>
            </div>
          </Link>
          <div className={styles.foot+' '+ui.foot}>
            <small className={styles.context}>{context[id]}</small>
            {preference && <button type="button" className={styles.defaultButton}
              aria-label={t(isDefault?'{view} is the default view':'Make {view} the default view',{view:t(title)})}
              title={t('Choose the Azure view that opens after sign-in in this browser')}
              aria-pressed={isDefault} disabled={!!preference.saving || isDefault}
              onClick={()=>void preference.save(id)}>
              {preference.saving===id?<Loader2 size={13} className="animate-spin"/>:<Star size={13}/>}
              {preference.saving===id?t('Saving…'):isDefault?t('Default view'):t('Make default')}
            </button>}
          </div>
        </article>
      })}
    </nav>
    <div className={ui.links}>{azureWorkspaces.map(({id,title,href,icon:Icon})=>
      <Link key={id} href={destination(id,href)}
        prefetch={false} aria-current={id===view?'page':undefined} onClick={close}><Icon size={14}/>{t(title)}</Link>
    )}</div>
  </>
}

export function AzureLensSwitcher({view,sourceName}:{view:AzureView;sourceName?:string}) {
  const {t}=useI18n()
  const [open,setOpen]=useState(false)
  const focusLink=useRef<HTMLAnchorElement>(null)
  const current=azureLenses.find(lens=>lens.id===view)
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild>
      <Button size="sm" variant="outline" className={styles.trigger}
        aria-label={current?t('Choose your Lens. Current view: {view}',{view:t(current.title)}):t('Azure Lens')}>
        <Aperture size={15}/>{current?<><span className={styles.triggerLabel}>{t('Azure Lens')}</span>{t(current.title)}</>:t('Azure Lens')}
        <ChevronDown size={14} className={styles.chevron}/>
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" sideOffset={10} collisionPadding={12} className={styles.content+' '+ui.content} aria-label={t('Azure Lens')}
      onOpenAutoFocus={event=>{event.preventDefault();focusLink.current?.focus()}}>
      {open && <Gallery key={sourceName} view={view} focusLink={focusLink} close={()=>setOpen(false)}/>}
    </PopoverContent>
  </Popover>
}
