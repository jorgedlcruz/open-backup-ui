'use client'
// Open Backup UI v1.5.0
import { createContext, useContext, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import Link from 'next/link'
import * as Popover from '@radix-ui/react-popover'
import { ArrowRight, Check, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { usePulseBubbleRows } from '@/hooks/use-pulse-bubble-rows'
import { activitySourceLabel } from '@/lib/overview/directory'
import type { HistoryDays, HistoryMode, HistoryOutcome, HistoryRow, HistorySource } from '@/lib/overview/history'
import { formatOutcomeRate, meetsOutcomeTarget, outcomeRate } from '@/lib/overview/outcome-rate'
import type { DailySummary } from '@/lib/overview/summary'
import styles from './pulse-history-details.module.css'

type Mark = {
  bucket: DailySummary; available: boolean; complete: boolean
  href?: string; label: string
}
type Scope = {
  historyRows?:HistoryRow[]
  platforms: readonly HistorySource[]
  historyHref: (selection:{day:string;outcome?:HistoryOutcome})=>string
  mode: HistoryMode; days: HistoryDays; sources: readonly HistorySource[]; categories: readonly string[]; sourceCategories?: Partial<Record<HistorySource,readonly string[]>>
  asOf: Partial<Record<HistorySource,string>>; target: number; sourceDays?: Partial<Record<HistorySource,DailySummary[]>>
}
type Active = { anchor: HTMLElement; mark: Mark; scope: Scope; scopeKey: string }
const labels = {success:'Succeeded',warning:'Warning',failed:'Failed',other:'Other'} as const
const outcomes = ['success','warning','failed','other'] as const
type Controls = {
  active: HTMLElement | null; activeHref?: string; dialogId: string
  open: (anchor: HTMLElement, mark: Mark, intent: 'hover' | 'focus' | 'touch' | 'keyboard') => void
  leave: () => void
}
const CardContext = createContext<Controls | null>(null)

export function PulseHistoryMark({className,style,children,...mark}:Mark & {
  className: string; style?: CSSProperties; children?: ReactNode
}) {
  const controls=useContext(CardContext)
  const ref=useRef<HTMLElement|null>(null)
  const firstTap=useRef(false)
  const expanded=!!controls?.active && ref.current===controls.active
  const events={
    className, style, 'aria-label':mark.label, 'aria-haspopup':'dialog' as const,
    'aria-expanded':expanded,'aria-controls':expanded?controls?.dialogId:undefined,'data-pulse-mark':'',
    onPointerEnter:(e:PointerEvent<HTMLElement>)=>{if(e.pointerType!=='touch')controls?.open(e.currentTarget,mark,'hover')},
    onPointerLeave:(e:PointerEvent<HTMLElement>)=>{if(e.pointerType!=='touch')controls?.leave()},
    onPointerDown:(e:PointerEvent<HTMLElement>)=>{firstTap.current=e.pointerType==='touch' && controls?.active!==e.currentTarget},
    onFocus:(e:React.FocusEvent<HTMLElement>)=>controls?.open(e.currentTarget,mark,'focus'),
    onBlur:()=>controls?.leave(),
    onClick:(e:MouseEvent<HTMLElement>)=>{
      if(firstTap.current || !mark.href) {
        firstTap.current=false
        e.preventDefault()
        controls?.open(e.currentTarget,mark,'touch')
      }
    },
    onKeyDown:(e:KeyboardEvent<HTMLElement>)=>{
      if(e.key==='ArrowDown' || e.key===' ' || (expanded && e.key==='Tab' && !e.shiftKey)) {
        e.preventDefault()
        controls?.open(e.currentTarget,mark,'keyboard')
      }
    },
  }
  if(mark.href) return <Link {...events} ref={el=>{ref.current=el}} href={expanded ? controls?.activeHref ?? mark.href : mark.href} prefetch={false}>{children}</Link>
  return <button {...events} ref={el=>{ref.current=el}} type="button">{children}</button>
}

export function PulseHistoryDetails({children,...scope}:Scope & {children:ReactNode}) {
  const dialogId=useId()
  const [active,setActive]=useState<Active|null>(null)
  const panel=useRef<HTMLDivElement>(null)
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
  const suppressFocus=useRef<HTMLElement|null>(null)
  const focusPanel=useRef(false)
  const openedByTouch=useRef(false)
  const scopeKey=JSON.stringify([scope.mode,scope.days,scope.platforms,scope.categories,scope.sourceCategories])
  const sourceLost=!!active && active.scope.sources.some(source=>!scope.sources.includes(source))
  const selected=active?.scopeKey===scopeKey && !sourceLost && active.anchor.isConnected ? active : null
  function cancel() { clearTimeout(timer.current) }
  useEffect(()=>()=>clearTimeout(timer.current),[])
  useEffect(()=>{
    clearTimeout(timer.current)
    openedByTouch.current=false
    setActive(null)
  },[scopeKey])
  useEffect(()=>{if(sourceLost)setActive(null)},[sourceLost])
  function dismiss(restoreFocus=false) {
    cancel()
    focusPanel.current=false
    openedByTouch.current=false
    if(restoreFocus && selected?.anchor.isConnected) {
      suppressFocus.current=selected.anchor
      selected.anchor.focus({preventScroll:true})
      suppressFocus.current=null
    }
    setActive(null)
  }
  function leave() {
    cancel()
    if(openedByTouch.current)return
    timer.current=setTimeout(()=>{
      if(panel.current?.contains(document.activeElement) || panel.current?.matches(':hover')) return
      if(selected?.anchor===document.activeElement && selected.anchor.matches(':focus-visible')) return
      setActive(null)
    },250)
  }
  function open(anchor:HTMLElement,mark:Mark,intent:'hover'|'focus'|'touch'|'keyboard') {
    if(suppressFocus.current===anchor) return
    cancel()
    if(intent==='touch' || selected?.anchor!==anchor)openedByTouch.current=intent==='touch'
    if(intent==='keyboard') {
      focusPanel.current=true
      if(selected?.anchor===anchor && panel.current) {
        panel.current.focus({preventScroll:true})
        focusPanel.current=false
      }
    }
    if(selected?.anchor===anchor) return
    // Keep row counts, reads and drilldown links on the same observation throughout inspection.
    const show=()=>setActive({anchor,mark,scope,scopeKey})
    if(intent==='hover')timer.current=setTimeout(show,180)
    else show()
  }
  return <CardContext.Provider value={{active:selected?.anchor??null,activeHref:selected?.mark.href,dialogId,open,leave}}>
    {children}
    <Popover.Root open={!!selected} onOpenChange={open=>{if(!open)dismiss()}}>
      {selected && <>
        <Popover.Anchor virtualRef={{current:selected.anchor}}/>
        <Popover.Portal><Popover.Content
          ref={panel} id={dialogId} role="dialog" aria-label={selected.mark.label} tabIndex={-1}
          className={styles.card} side="top" align="center" sideOffset={6} collisionPadding={10}
          onPointerEnter={cancel} onPointerLeave={e=>{if(e.pointerType!=='touch')leave()}} onFocus={cancel}
          onOpenAutoFocus={e=>{e.preventDefault();if(focusPanel.current){panel.current?.focus({preventScroll:true});focusPanel.current=false}}}
          onCloseAutoFocus={e=>e.preventDefault()}
          onEscapeKeyDown={e=>{e.preventDefault();dismiss(!!panel.current?.contains(document.activeElement))}}
          onInteractOutside={e=>{
            if(e.target instanceof Element && e.target.closest('[data-pulse-mark]')) e.preventDefault()
          }}>
          <CardBody key={JSON.stringify([selected.mark.bucket.day,scopeKey])}
            mark={selected.mark} scope={selected.scope} dismiss={()=>dismiss(true)}/>
        </Popover.Content></Popover.Portal>
      </>}
    </Popover.Root>
  </CardContext.Provider>
}

function CardBody({mark,scope,dismiss}:{mark:Mark;scope:Scope;dismiss:()=>void}) {
  const {t,formatDate,formatNumber}=useI18n()
  const {bucket,available,complete}=mark
  const total=outcomes.reduce((sum,key)=>sum+bucket.counts[key],0)
  const rate=available ? outcomeRate(bucket.counts) : null
  const met=meetsOutcomeTarget(rate,scope.target)
  const [outcome,setOutcome]=useState<HistoryOutcome>()
  const [page,setPage]=useState(0)
  const href=mark.href && scope.historyHref({day:bucket.day,outcome})
  const fetched=usePulseBubbleRows(!scope.historyRows && outcome && available ? {
    day:bucket.day,outcome,mode:scope.mode,days:scope.days,categories:scope.categories,sourceCategories:scope.sourceCategories,
    sources:scope.sources.filter(source=>!scope.sourceDays?.[source] || scope.sourceDays[source].some(row=>row.day===bucket.day && row.counts[outcome]>0)),
    asOf:scope.asOf,expected:bucket.counts[outcome],summaryComplete:complete,
  }:null,page)
  const matching=scope.historyRows?.filter(row=>row.startedAt.slice(0,10)===bucket.day && row.outcome===outcome)
  const rows=matching ? {rows:matching.slice(page*10,(page+1)*10),loading:false,partial:!complete,hasNext:matching.length>(page+1)*10} : fetched
  const heading=scope.mode==='jobs'?'Matching job sessions':'Matching object tasks'
  return <>
    <div className={styles.header}>
      <div><h3>{formatDate(bucket.day,{dateStyle:'long',timeZone:'UTC'})}</h3>
        <div className={styles.subtitle}>{t(scope.mode==='jobs'?'Job sessions':'Object tasks')} <strong>{available?formatNumber(total):'—'}</strong><span>UTC</span></div>
      </div>
      <button type="button" onClick={dismiss} aria-label={t('Close')} className={styles.iconButton}><X size={15}/></button>
    </div>
    {available ? <>
      <div className={styles.counts} role="group" aria-label={t('Status')}>
        {outcomes.map(key=><button type="button" key={key} data-outcome={key} aria-pressed={outcome===key}
          disabled={bucket.counts[key]===0} onClick={()=>{setOutcome(key);setPage(0)}}>
          <span><i aria-hidden="true"/>{t(labels[key])}</span>
          <strong>{formatNumber(bucket.counts[key])}</strong>{bucket.counts[key]>0 && <ChevronRight size={12} aria-hidden="true"/>}
        </button>)}
      </div>
      <div className={styles.rate}>
        <span>{t('Succeeded or warning')} <strong>{formatOutcomeRate(rate,formatNumber)}</strong></span>
        <span data-met={met??undefined} title={met===null?undefined:t(met?'Target met':'Below target')}>
          {met!==null && (met?<Check size={12} aria-label={t('Target met')}/>:<span aria-label={t('Below target')}>↓</span>)}
          {t('Target {rate}',{rate:formatOutcomeRate(scope.target,formatNumber)})}
        </span>
      </div>
    </> : <p className={styles.notice}>{t('Unavailable')}</p>}
    {outcome && available && <div className={styles.matches}>
      <div className={styles.listTitle}><h4>{t(heading)}</h4><span>{t(labels[outcome])} · {formatNumber(bucket.counts[outcome])}</span></div>
      <div className={styles.list} aria-busy={rows.loading}>
        {rows.rows.length>0 ? <ul>
          {rows.rows.map(row=><li key={row.id}>
            {row.href?<Link href={row.href} prefetch={false} className={styles.rowName}>{row.name}</Link>:<span className={styles.rowName}>{row.name}</span>}
            <small><span className={styles.rowStatus} data-outcome={row.outcome}><i aria-hidden="true"/>{t(labels[row.outcome])}</span> · {t(activitySourceLabel(row))} · <time dateTime={row.startedAt}>{formatDate(row.startedAt,{hour:'2-digit',minute:'2-digit',timeZone:'UTC'})}</time></small>
            {row.resultMessage && <details className={styles.reason}><summary>{t('Details')}</summary><p>{row.resultMessage}</p></details>}
          </li>)}
        </ul> : <p className={styles.notice} role="status">{t(rows.loading?'Loading records…':rows.partial?'No matching records in the available data.':'No matching records')}</p>}
      </div>
      {(page>0 || rows.hasNext || bucket.counts[outcome]>10) && <div className={styles.pages}>
        <button type="button" aria-label={t('Previous')} aria-disabled={page===0||rows.loading}
          onClick={()=>{if(page>0 && !rows.loading)setPage(page-1)}}><ChevronLeft size={15}/></button>
        <span aria-live="polite">{t('Page {page}',{page:formatNumber(page+1)})}</span>
        <button type="button" aria-label={t('Next')} aria-disabled={!rows.hasNext||rows.loading}
          onClick={()=>{if(rows.hasNext && !rows.loading)setPage(page+1)}}><ChevronRight size={15}/></button>
      </div>}
    </div>}
    {(!complete || (outcome && rows.partial)) && <p className={styles.notice}>{t('History is incomplete for this day.')}</p>}
    {href && <Link className={styles.history} href={href} prefetch={false}>{t('View full history')}<ArrowRight size={14}/></Link>}
  </>
}
