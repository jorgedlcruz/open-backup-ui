'use client'
// Open Backup UI v1.6.0
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArchiveRestore, ArrowLeft, ArrowRight, Check, CircleCheck, Cloud, Database, ExternalLink,
  FolderOpen, HardDrive, Loader2, Monitor, Network, ShieldCheck, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { Notice } from '@/components/investigation/shared'
import { ApplicationRequestError } from '@/lib/api/application-request'
import { destinations, needsAccount, operations, type RecoveryReview, type RestoreContext } from '@/lib/vbazure/recovery'
import { restoreActions, type AzureRestoreAction } from '@/lib/vbazure/restore-actions'
import type { AzureRestoreDraft } from '@/lib/vbazure/restore-spec'
import { bytes, hrefFor, Protection } from './presentation'
import { defaultDraft, Impact, recoveryPost, RestoreFields } from './restore-fields'
import { RecoveryMonitor } from './restore-monitor'
import { VmRestoreDiagram, vmPreview } from './vm-restore-diagram'
import diagram from './vm-restore-diagram.module.css'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './restore.module.css'

const methods:Record<AzureRestoreAction,[LucideIcon,string]>={
  vm:[Monitor,'Recover the full VM, including its OS and data disks.'],
  disks:[HardDrive,'Choose individual managed disks to recover.'],
  files:[FolderOpen,'Open a temporary session to browse files and folders.'],
  retrieve:[ArchiveRestore,'Bring archived data online before restoring it.'],
  sql:[Database,'Recover the database on the original server or another server.'],
  postgres:[Database,'Recover the databases captured at this point.'],
  cosmos:[Database,'Restore to a different Cosmos DB account.'],
  vnet:[Network,'Recover the network configuration for this subscription.'],
}
const titles=['Recovery method','Restore settings','Review']
const sessionList='/vbazure/sessions?view=recovery'
const actionName = (operation:AzureRestoreAction)=>operation==='retrieve'?'Start retrieval':operation==='files'?'Start file recovery':'Start restore'

function Wizard({context}:{context:RestoreContext}) {
  const {source,object,point}=context
  const available = restoreActions(point)
  const [draft,setDraft]=useState(()=>defaultDraft(context,available[0]))
  const [options,setOptions]=useState(context.options)
  const [step,setStep]=useState(0)
  const [ready,setReady]=useState(false)
  const [review,setReview]=useState<RecoveryReview>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [uncertain,setUncertain]=useState(false)
  const guard=useRef(false)
  const title=useRef<HTMLHeadingElement>(null)
  const router=useRouter()
  const returnHref=hrefFor('objects',{object:object.id,point:point.id})
  const identity={object:object.id,point:point.id,source:source.id}
  const change=(fields:Partial<AzureRestoreDraft>)=>{setDraft(prev=>({...prev,...fields})); setError('')}
  const move=(next:number)=>{
    setStep(next);setError('')
    if(next!==2)setReview(undefined)
    setReady(false)
    requestAnimationFrame(()=>{title.current?.focus({preventScroll:true});title.current?.scrollIntoView({block:'start'})})
  }
  async function requestReview() {
    if (guard.current || !ready) return
    guard.current=true;setBusy(true);setError('')
    try {
      const result=await recoveryPost<RecoveryReview>({...identity,step:'review',draft})
      setReview(result);move(2)
    } catch(err) {setError((err as Error).message)}
    finally {guard.current=false;setBusy(false)}
  }
  async function submit() {
    if (step!==2 || !review?.ticket || uncertain || guard.current) return
    guard.current=true;setBusy(true);setError('')
    try {
      const result=await recoveryPost<{sessionId:string}>({...identity,step:'submit',draft,ticket:review.ticket})
      if (!result.sessionId) throw Error('Missing session receipt.')
      router.replace('/vbazure/restore?'+new URLSearchParams({source:source.id, session:result.sessionId}))
    } catch(err) {
      const definite=err instanceof ApplicationRequestError && err.uncertain===false
      if(definite) {
        setError(err.message);guard.current=false
        setReview(undefined);setStep(1)
      } else {
        setError('The recovery outcome is unknown. Check Recovery sessions on this appliance before trying again.')
        setUncertain(true)
      }
      setBusy(false)
    }
  }
  const canReview=ready && !!draft.reason.trim() && (!needsAccount(draft.operation,draft.mode) || !!draft.serviceAccountId)
    && (draft.operation!=='disks' || !!draft.diskIds?.length)
  const vm=step>0 && draft.operation==='vm' ? review?.vmRestore ?? vmPreview(context,options,draft) : undefined
  return <main className={ops.console}>
    <div className={styles.root}>
      <header className={ops.header}>
        <div>
          <Link href={returnHref} className={ui.headerLink}><ArrowLeft size={14}/>{object.name}</Link>
          <h1>{draft.operation==='retrieve'?'Retrieve archived data':'Restore '+object.name}</h1>
        </div>
        <Button size="sm" variant="outline" asChild><Link href={returnHref}>{uncertain?'Back to object':'Cancel'}</Link></Button>
      </header>
      <ol className={styles.steps}>{titles.map((label,i)=>
        <li key={label} aria-current={step===i?'step':undefined} data-done={step>i}>
          <button type="button" disabled={busy || uncertain || step<=i} onClick={()=>move(i)}>
            <span>{step>i?<Check size={13}/>:i+1}</span>{label}
          </button>
        </li>)}</ol>
      <div className={styles.layout+' '+diagram.layout} data-vm={!!vm}>
        <div>
          <section className={ops.panel}>
            <header className={styles.sectionTitle}>
              <div>
                <h2 ref={title} tabIndex={-1}>{titles[step]}</h2>
                <p>{step===0?'Choose what to recover from this point.':step===1?'Choose the destination and recovery options.':'Check the resource, recovery point and destination before continuing.'}</p>
              </div>
              <ShieldCheck size={19}/>
            </header>
            <div className={styles.content}>
              {step===0 && <div className={styles.methods}>{available.map(action=>{
                const [Icon,detail]=methods[action]
                return <button type="button" key={action} aria-pressed={draft.operation===action}
                  onClick={()=>{if(action!==draft.operation)setDraft(defaultDraft(context,action))}}>
                  <Icon size={20}/><span><strong>{operations[action]}</strong><small>{detail}</small></span>
                  {draft.operation===action?<CircleCheck size={17}/>:<i/>}
                </button>
              })}</div>}
              {step===1 && <form id="azure-settings" onSubmit={e=>{e.preventDefault();if(canReview)void requestReview()}}>
                <RestoreFields context={context} draft={draft} change={change} busy={busy} ready={setReady} onOptions={setOptions}/>
              </form>}
              {step===2 && review && <>
                <Impact draft={draft} vmFiles={draft.operation==='files' && point.source==='virtualMachines'}/>
                {review.validationWarnings && <div role="status" className={styles.impact} data-risk={!!review.validationWarnings.length}>
                  <ShieldCheck size={16}/>
                  <div><strong>{review.validationWarnings.length ? 'Veeam checked the destination with warnings' : 'Veeam verified the destination'}</strong>
                    {review.validationWarnings.map(warning=><p key={warning} className="mt-1">{warning}</p>)}
                  </div>
                </div>}
                <dl className={styles.review}>
                  {review.summary.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
                </dl>
                {!uncertain && <small className={styles.muted}>This review expires at {new Date(review.expiresAt).toISOString().slice(11,16)} UTC.</small>}
              </>}
              {error && <div role="alert" className={styles.impact} data-risk="true"><ShieldCheck size={16}/>{error}</div>}
            </div>
          </section>
          <footer className={styles.buttons}>
            {step>0 && !uncertain && <Button variant="outline" disabled={busy} onClick={()=>move(step-1)}><ArrowLeft/>Back</Button>}
            {step===0 && <Button onClick={()=>move(1)}>Continue<ArrowRight/></Button>}
            {step===1 && <Button form="azure-settings" type="submit" disabled={busy||!canReview}>
              {busy?<Loader2 className="animate-spin"/>:<ShieldCheck/>}{busy?'Checking settings…':'Review settings'}</Button>}
            {step===2 && !uncertain && <Button disabled={busy || !review?.ticket}
              onClick={()=>void submit()}>{busy?<Loader2 className="animate-spin"/>:<ArchiveRestore/>}{busy?'Submitting…':actionName(draft.operation)}</Button>}
            {uncertain && <Button asChild><Link href={sessionList}>Check recovery sessions<ExternalLink/></Link></Button>}
          </footer>
        </div>
        {vm ? <aside className={diagram.preview}>
          <VmRestoreDiagram details={vm} compact tier={point.tier} appliance={source.name}/>
        </aside> : <aside className={ops.panel+' '+styles.aside}>
          <div className={styles.source}><Cloud size={17}/>Recovery source</div>
          <strong>{object.name}</strong>
          <p>{object.type}</p>
          <dl>{[
            ['Appliance',source.name],['Subscription',object.subscription],['Region',point.region || object.region],
            ['Resource group',object.resourceGroup],['Restore point (UTC)',point.at.replace('T',' ').slice(0,19)],
            ['Protection',<Protection key="kind" kinds={[point.kind]}/>],['Tier',point.tier],
            ['Size',point.sizeBytes!=null?bytes(point.sizeBytes):''],['Method',operations[draft.operation]],
            ['Destination',step && draft.operation!=='retrieve'?destinations[draft.mode]:''],
          ].map(([label,value])=>value?<div key={String(label)}><dt>{label}</dt><dd>{value}</dd></div>:null)}</dl>
        </aside>}
      </div>
    </div>
  </main>
}

function Start({object,point}:{object:string;point:string}) {
  const [context,setContext]=useState<RestoreContext>()
  const [error,setError]=useState('')
  const [retry,setRetry]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    setError('')
    recoveryPost<RestoreContext>({step:'options',object,point,selection:{}},controller.signal)
      .then(value=>{if(!controller.signal.aborted)setContext(value)})
      .catch(err=>{if(!controller.signal.aborted)setError(err.message)})
    return ()=>controller.abort()
  },[object,point,retry])
  if(error)return <div className={ops.console}><Notice error>{error}</Notice>
    <div className={styles.buttons}><Button asChild variant="outline"><Link href="/vbazure/objects">Protected Data</Link></Button>
      <Button onClick={()=>setRetry(r=>r+1)}>Try again</Button></div></div>
  if(!context)return <DataLoading status="Checking the restore point and eligible Azure accounts…"/>
  return <Wizard context={context}/>
}

export function AzureRecovery() {
  const query=useSearchParams()
  const object=query.get('object'),point=query.get('point'),session=query.get('session'),source=query.get('source')
  if(session && source)return <RecoveryMonitor key={source+session} source={source} session={session}/>
  if(object && point)return <Start key={object+point} object={object} point={point}/>
  return <div className={ops.console}><Notice>Choose a restore point in <Link className="underline" href="/vbazure/objects">Protected Data</Link>.</Notice></div>
}
