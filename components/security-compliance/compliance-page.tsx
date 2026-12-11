'use client'
// Open Backup UI v1.5.0
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, CalendarClock, Play, RefreshCw } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useDisplayFormat } from '@/components/providers/use-display-format'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { Empty, Notice, Panel, useEvidence, useRefresh } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import { vbrError } from '@/lib/i18n/vbr-errors'
import { groups, pendingRun, type ComplianceData } from '@/lib/security-compliance/model'
import { RemediationGuide } from './remediation-guide'
import { FindingRemediation } from './finding-remediation'
import { ActionReview, type Review } from './action-review'
import { ChecksGrid, CheckStatus } from './checks-grid'
import ops from '@/components/operations/operations.module.css'
import styles from './compliance.module.css'

const getData = (signal: AbortSignal) => applicationRequest<ComplianceData>('/api/vbr/security-compliance',{signal})
const root='/vbr/security-compliance'
export function CompliancePage({id}:{id?:string}) {
  const {t}=useI18n()
  const {refresh,revision}=useRefresh()
  const {data,loading,error}=useEvidence(getData,revision)
  return <main className={ops.console}>
    {error || !data ? <><header className={ops.header}><h1>{t('Security & Compliance')}</h1><Button variant="outline" size="sm" onClick={refresh} disabled={loading}>{t('Refresh')}</Button></header>
      {error?<Notice error>{vbrError(t,error)}</Notice>:<DataLoading status={t('Loading analyzer results…')}/>}</>
    : <ComplianceView key={data.sourceKey + (id || '')} data={data} id={id} loading={loading} refresh={refresh}/>}
  </main>
}

function ComplianceView({data,id,loading,refresh}:{data:ComplianceData;id?:string;loading:boolean;refresh:()=>void}) {
  const {t}=useI18n(),{date}=useDisplayFormat()
  const [review,setReview]=useState<Review|null>(null),[receipt,setReceipt]=useState<{message:string;session?:string}|null>(null)
  const reviewArea=useRef<HTMLDivElement>(null), reviewTrigger=useRef<HTMLElement|null>(null)
  useEffect(()=>{if(review)reviewArea.current?.focus()},[review])
  const check=id?data.checks.find(c=>c.id.toLowerCase()===id.toLowerCase()):undefined
  const open=(view:Review)=>{
    reviewTrigger.current=document.activeElement instanceof HTMLElement?document.activeElement:null
    setReceipt(null);setReview(view)
  }
  const closeReview=()=>{
    setReview(null)
    requestAnimationFrame(()=>{if(reviewTrigger.current?.isConnected)reviewTrigger.current.focus()})
  }
  const run=data.lastRun, schedule=data.schedule
  return <>
    {id&&<Link href={root} className={ops.backLink}><ArrowLeft size={14}/>{t('Security & Compliance')}</Link>}
    <header className={ops.header}><div><h1>{id?(check?.bestPractice || t('Security check')):t('Security & Compliance')}</h1>
      <span className={ops.source}><span className={ops.dot}/>{data.source}</span></div>
      <div className={ops.headerControls}>
        <Button size="sm" variant="outline" disabled={loading} onClick={refresh}><RefreshCw size={15} className={loading?'animate-spin':''}/>{t('Refresh')}</Button>
        {!id && schedule && <Button size="sm" variant="outline" disabled={!!review} onClick={()=>open({kind:'schedule',data,timing:schedule})}><CalendarClock size={15}/>{t('Schedule')}</Button>}
        <Button size="sm" disabled={!!review || pendingRun(run?.state)} onClick={()=>open({kind:'analyze',data})}><Play size={15}/>{t(pendingRun(run?.state)?'Scan in progress':'Run analyzer')}</Button>
      </div></header>
    {receipt && <p role="status" className={styles.receipt}>{t(receipt.message)} {receipt.session&&<Link href={'/vbr/sessions/'+receipt.session}>{t('View session')} <ArrowRight size={14}/></Link>}</p>}
    {review && <div tabIndex={-1} ref={reviewArea} className={styles.review}><ActionReview review={review} close={closeReview} onDone={(message,session)=>{closeReview();setReceipt({message,session});refresh()}}/></div>}
    {!data.complete && <Notice>{t('VBR returned partial check results. Counts include the checks loaded.')}</Notice>}
    {!id && <><div className={styles.scanMeta}>
      <span>{t('Last scan')} {run?<Link href={'/vbr/sessions/'+run.id}>{date(run.creationTime)} · {t(run.result?.result && !pendingRun(run.state)?run.result.result:run.state)} <ArrowRight size={13}/></Link>
        :t(data.runUnavailable?'Unavailable':'No scan reported')}</span>
      <span>{t('Schedule')} <strong>{!schedule?t('Unavailable'):schedule.daily?t('Daily at {time} (server time)',{time:schedule.time?.slice(0,5) || '—'}):t('Manual')}</strong></span>
    </div><ChecksGrid data={data} disabled={!!review} onReview={open} refresh={refresh}/></>}
    {id && (check ? <div className={styles.finding}>
      <Panel title="Check details" action={check.status==='Suppressed'
        ? <Button size="sm" variant="outline" disabled={!!review} onClick={()=>open({kind:'reset',check,data})}>{t('Include check')}</Button>
        : <Button size="sm" variant="outline" disabled={!!review} onClick={()=>open({kind:'exclude',check,data})}>{t('Exclude check')}</Button>}>
        <dl className={styles.facts+' '+styles.resultFacts}>
          <div><dt>{t('Status')}</dt><dd><CheckStatus value={check.status}/></dd></div>
          {check.group && <div><dt>{t('Group')}</dt><dd>{t(groups[check.group] || check.group)}</dd></div>}
          {run && <div><dt>{t('Last scan')}</dt><dd><Link className={styles.scanLink} href={'/vbr/sessions/'+run.id}>{date(run.creationTime)} <ArrowRight size={13} aria-hidden/></Link></dd></div>}
          {check.note && <div className={styles.findingNote}><dt>{t('Note')}</dt><dd>{check.note}</dd></div>}
        </dl>
      </Panel>
      <FindingRemediation check={check} data={data} disabled={!!review} onApplied={refresh}/>
      <RemediationGuide check={check}/>
    </div> : <Empty>{t('This check was not returned by the selected backup server.')}</Empty>)}
  </>
}
