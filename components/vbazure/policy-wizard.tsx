'use client'
// Open Backup UI v1.6.0
import { useEffect, useRef, useState } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, Check, ChevronRight, CircleCheck, CircleDollarSign, Cloud, Loader2,
  Monitor, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import type { PolicyCreated, PolicyOptions, PolicyReview } from '@/lib/vbazure/policy-create'
import { initialEditor, policyDraft, validProtection, type Editor } from '@/lib/vbazure/policy-editor'
import { hrefFor } from '@/lib/vbazure/links'
import { PolicyMachines } from './policy-machines'
import { PolicyProtection, SlaRules, usePlanSummary } from './policy-protection'
import ops from '@/components/operations/operations.module.css'
import base from './restore.module.css'
import ui from './azure.module.css'
import styles from './policy-wizard.module.css'

const endpoint='/api/vbazure/policy-create'
const jobs='/vbazure/jobs'
const steps=['Select VMs','Protection settings','Review & create'] as const

function post<T>(body:object) {
  return applicationRequest<T>(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
}

function CostReview({editor,options,review}:{editor:Editor;options:PolicyOptions;review:PolicyReview}) {
  const {t,formatNumber,formatDate}=useI18n()
  const summary=usePlanSummary()
  const rows=summary(editor,options)
  const account=options.accounts.find(row=>row.id===editor.accountId)
  return <>
    <div className={styles.cost}>
      <CircleDollarSign size={26}/>
      <div>{t('Estimated monthly cost')}
        <strong>{review.monthlyUsd===undefined?t('Estimate unavailable'):formatNumber(review.monthlyUsd,
          {style:'currency',currency:'USD',currencyDisplay:'code'})}</strong>
      </div>
      <small>{t('Review expires at {time}',{time:formatDate(review.expiresAt,{timeStyle:'short'})})}</small>
    </div>
    {!!review.warnings?.length && <div className={base.impact} data-risk>
      <div>{review.warnings.map(w=><p key={w}>{t(w)}</p>)}</div>
    </div>}
    <dl className={base.review}>
      <div><dt>{t('Policy name')}</dt><dd>{editor.name.trim()}</dd></div>
      {editor.description.trim() && <div><dt>{t('Description')}</dt><dd>{editor.description.trim()}</dd></div>}
      <div><dt>{t('Azure service account')}</dt><dd>{account?.name}</dd></div>
      {rows.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
    {editor.kind==='sla' && <SlaRules sla={options.slas.find(row=>row.id===editor.slaId)}/>}
  </>
}

function Selection({editor,options,step,change}:{editor:Editor;options:PolicyOptions;step:number;change:(values:Partial<Editor>)=>void}) {
  const {formatNumber,t}=useI18n()
  const {machines}=editor
  const regions=Array.from(new Set(machines.map(vm=>vm.region)))
  return <aside className={ops.panel+' '+base.aside+' '+styles.summary}>
    <div className={styles.source}><Cloud size={16}/>{options.source.name}</div>
    <div className={styles.summaryTitle}>{editor.kind==='classic'?t('Classic policy'):t('SLA-based policy')}</div>
    <strong>{editor.name.trim()||t('New policy')}</strong>
    <div className={styles.stats}>
      <div><strong>{formatNumber(machines.length)}</strong>{t('VMs selected')}</div>
      <div><strong>{formatNumber(regions.length)}</strong>{t('Regions')}</div>
    </div>
    {machines.length>0 ? <>
      <ul aria-label={t('Selected VMs')}>
        {machines.map(vm=><li key={vm.id}>
          <Monitor size={14}/><span>{vm.name}<small>{vm.region} · {vm.resourceGroup}</small></span>
          {step===0 && <button type="button" aria-label={t('Remove {name}',{name:vm.name})}
            onClick={()=>change({machines:machines.filter(m=>m.id!==vm.id)})}><X size={14}/></button>}
        </li>)}
      </ul>
      {step===0 && <Button type="button" variant="link" size="sm" className="px-0" onClick={()=>change({machines:[]})}>
        {t('Clear selection')}</Button>}
    </> : <p>{t('Select VMs to see them here.')}</p>}
  </aside>
}

function Wizard({options,reload,refreshing}:{options:PolicyOptions;reload:()=>void;refreshing:boolean}) {
  const query=useSearchParams()
  const router=useRouter()
  const {t,formatNumber}=useI18n()
  const [editor,setEditor]=useState(()=>initialEditor(options,query))
  const [step,setStep]=useState(0)
  const [review,setReview]=useState<PolicyReview>()
  const [busy,setBusy]=useState(false)
  const [uncertain,setUncertain]=useState(false)
  const [expired,setExpired]=useState(false)
  const [error,setError]=useState('')
  const locked=useRef(false)
  const progress=useRef<HTMLOListElement>(null)
  const heading=useRef<HTMLHeadingElement>(null)
  const classic=editor.kind==='classic'
  const validScope=editor.name.trim() && editor.machines.length && options.accounts.some(row=>row.id===editor.accountId)
  const canReview=!!validScope && validProtection(editor,options)
  const move=(next:number)=>{
    setError('')
    if (next!==2) setReview(undefined)
    setStep(next)
    requestAnimationFrame(()=>{
      heading.current?.focus({preventScroll:true})
      progress.current?.scrollIntoView({block:'nearest'})
    })
  }
  function change(patch:Partial<Editor>) {
    if(locked.current)return
    setEditor(current=>({...current,...patch}))
    setError('')
    setReview(undefined)
  }
  useEffect(()=>{
    if(!review)return
    const timer=setTimeout(()=>setExpired(true),Math.max(Date.parse(review.expiresAt)-Date.now(),0))
    return ()=>clearTimeout(timer)
  },[review])
  async function advance() {
    if(locked.current || refreshing || uncertain || !validScope)return
    if(step===0){move(1);return}
    if(!canReview)return
    const create=step===2 && review && !expired
    if(create && Date.parse(review.expiresAt)<=Date.now()){setExpired(true);return}
    locked.current=true
    setBusy(true)
    setError('')
    const payload={source:options.source.id,draft:policyDraft(editor,options)}
    try {
      if(create) {
        const result=await post<PolicyCreated>({...payload,action:'create',token:review.token})
        if(!result?.id)throw Error()
        router.replace(hrefFor('jobs',{policy:result.id}))
        return
      }
      const result=await post<PolicyReview>({...payload,action:'review'})
      setReview(result)
      setExpired(false)
      move(2)
    } catch(err) {
      if(create && (!(err instanceof ApplicationRequestError)||err.uncertain!==false)) {
        setUncertain(true)
        setError('The policy could not be confirmed. Check Jobs & Policies before trying again.')
      } else {
        if(create)move(1)
        setError((err as Error).message)
      }
    }
    setBusy(false)
    locked.current=false
  }
  const disabled=busy||refreshing||!validScope||step>0&&!canReview
  const next=step===0?t('Continue'):step===1?t('Review policy'):expired?t('Refresh estimate'):t('Create policy')
  return <div className={base.root}>
    <header className={ops.header}>
      <div><Link href={jobs} className={ui.headerLink}><ArrowLeft size={14}/>{t('Jobs & Policies')}</Link>
        <h1>{classic?t('New classic policy'):t('New SLA-based policy')}</h1>
      </div>
      {!busy && !uncertain && <Button size="sm" variant="outline" asChild><Link href={jobs}>{t('Cancel')}</Link></Button>}
    </header>
    <ol ref={progress} className={base.steps+' '+styles.progress}>
      {steps.map((label,i)=><li key={label} aria-current={step===i?'step':undefined} data-done={step>i}>
        <button type="button" disabled={busy||uncertain||step<=i} onClick={()=>move(i)}>
          <span>{step>i?<Check size={14}/>:formatNumber(i+1)}</span>{t(label)}
        </button>
      </li>)}
    </ol>
    <div className={base.layout}>
      <div>
        <section className={ops.panel}>
          <header className={base.sectionTitle}>
            <div><h2 ref={heading} tabIndex={-1}>{step===0?t('Azure VMs'):step===2?t('Review policy'):
              classic?t('Schedule and retention'):t('SLA and storage')}</h2>
              <p>{step===0?t('Choose the virtual machines to protect.'):step===2?t('Check the scope, settings and estimated cost.'):
                classic?t('Set the backup schedule and retention.'):t('Choose an SLA and where to store backups.')}</p>
            </div>
            {step===0?<Monitor size={20}/>:step===1?<ShieldCheck size={20}/>:<CircleCheck size={20}/>}
          </header>
          <fieldset className={base.content} disabled={busy||uncertain}>
            {step===0 && <PolicyMachines options={options} editor={editor} change={change}/>}
            {step===1 && <PolicyProtection editor={editor} options={options} change={change} reload={reload} busy={refreshing}/>}
            {step===2 && review && <CostReview editor={editor} review={review} options={options}/>}
            {expired && step===2 && !uncertain && <div role="status" className={base.impact}>{t('Review expired. Check your settings again.')}</div>}
            {error && <div role="alert" className={base.impact} data-risk>{azureMessage(t,error)}</div>}
          </fieldset>
        </section>
        <footer className={base.buttons}>
          {step>0&&!uncertain && <Button type="button" variant="outline" disabled={busy} onClick={()=>move(step-1)}><ArrowLeft/>{t('Back')}</Button>}
          {uncertain ? <Button asChild><Link href={jobs}>{t('Jobs & Policies')}<ChevronRight/></Link></Button> :
            <Button type="button" disabled={disabled} onClick={advance}>
              {busy?<><Loader2 className="animate-spin"/>{step===2&&!expired?t('Creating policy…'):t('Checking policy and estimating cost…')}</>:
                <>{next}{step===2&&!expired?<ShieldCheck/>:<ArrowRight/>}</>}
            </Button>}
        </footer>
      </div>
      <Selection editor={editor} options={options} step={step} change={change}/>
    </div>
  </div>
}

export function PolicyWizard() {
  const {t}=useI18n()
  const query=useSearchParams()
  const source=query.get('source')
  const [options,setOptions]=useState<PolicyOptions>()
  const [error,setError]=useState('')
  const [revision,setRevision]=useState(0)
  const [refreshing,setRefreshing]=useState(true)
  const loadedSource=useRef<string | undefined>(undefined)
  useEffect(()=>{
    const controller=new AbortController()
    setRefreshing(true)
    setError('')
    const pinned=source || (revision ? loadedSource.current : undefined)
    const params=pinned ? '?'+new URLSearchParams({source:pinned}) : ''
    applicationRequest<PolicyOptions>(endpoint+params,{signal:controller.signal}).then(result=>{
      if(!controller.signal.aborted){loadedSource.current=result.source.id;setOptions(result)}
    }).catch(err=>{if(!controller.signal.aborted)setError(err.message)})
      .finally(()=>{if(!controller.signal.aborted)setRefreshing(false)})
    return ()=>controller.abort()
  },[source,revision])
  const reload=()=>setRevision(r=>r+1)
  return <main className={ops.console}>
    {error && <Notice error>{azureMessage(t,error)} <Button onClick={reload} variant="outline" size="sm"><RefreshCw/>{t('Retry')}</Button>
      <Link href={jobs}>{t('Jobs & Policies')}</Link></Notice>}
    {!options && refreshing && <DataLoading status={t('Loading policy settings…')}/>}
    {options && (!source || options.source.id===source) &&
      <Wizard key={query.toString()} options={options} refreshing={refreshing} reload={reload}/>}
  </main>
}
