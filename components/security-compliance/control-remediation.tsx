'use client'
// Open Backup UI v1.5.0
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { applicationRequest } from '@/lib/api/application-request'
import { useI18n } from '@/components/providers/i18n-provider'
import type { SecurityCheck } from '@/lib/security-compliance/model'
import type { ControlKind, ControlReview, ControlReceipt } from '@/lib/security-compliance/control-review'
import styles from './compliance.module.css'

const headers:Record<ControlKind,string>={
  mfa:'Enable console MFA',hostTrust:'Require approval for new Linux hosts',proxy:'Encrypt proxy network traffic',ssh:'Use an SSH key for this Linux host',
}
const descriptions:Record<ControlKind,string>={
  mfa:'Interactive console users will need a second factor. Check recovery access and service accounts before enabling MFA.',
  hostTrust:'VBR will require fingerprint verification when it encounters an unknown Linux host.',
  proxy:'VBR will enable NBDSSL for the selected Network-mode proxy. VBR tracks the change in an infrastructure session.',
  ssh:'Choose a saved SSH account whose public key is already authorized on the selected host.',
}
type Props={kind:ControlKind;check:SecurityCheck;sourceKey:string;disabled:boolean;onApplied:()=>void}
const endpoint='/api/vbr/security-compliance/control'

export function ControlRemediation({kind,check,sourceKey,disabled,onApplied}:Props) {
  const {t}=useI18n()
  const [plan,setPlan]=useState<ControlReview|null>(null),[error,setError]=useState(''),[receipt,setReceipt]=useState<ControlReceipt|null>(null)
  const [selected,setSelected]=useState(''),[keyId,setKeyId]=useState(''),[readVersion,reload]=useState(0)
  const [busy,setBusy]=useState(false)
  const write=useRef<AbortController|null>(null)
  useEffect(()=>{
    const controller=new AbortController()
    setPlan(null);setSelected('');setKeyId('');setError('');setReceipt(null);setBusy(false)
    applicationRequest<ControlReview>(endpoint+'?'+new URLSearchParams({id:check.id,sourceKey}),{signal:controller.signal}).then(review=>{
      if(controller.signal.aborted)return
      setPlan(review)
      if(review.targets.length===1)setSelected(review.targets[0].id)
    }).catch(err=>{if(!controller.signal.aborted)setError(err instanceof Error?err.message:'Could not connect to VBR.')})
    return ()=>{controller.abort();write.current?.abort()}
  },[check.id,sourceKey,readVersion])
  const target=plan?.targets.find(x=>x.id===selected)
  const canApply=!!target && (kind!=='ssh'||plan?.keys.some(k=>k.id===keyId))
  async function apply() {
    if(!canApply || !target || disabled || write.current)return
    const controller=new AbortController()
    write.current=controller
    setBusy(true)
    try {
      const result=await applicationRequest<ControlReceipt>(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        signal:controller.signal,body:JSON.stringify({id:check.id,sourceKey,version:target.version,targetId:target.id,
          expectedStatus:'Violation',confirmed:true,...(kind==='ssh'?{keyId}:{})})})
      if(controller.signal.aborted)return
      setReceipt(result)
      onApplied()
    }catch(err){
      if(!controller.signal.aborted){setPlan(null);setError(err instanceof Error?err.message:'VBR did not confirm the configuration change. Review the current settings.')}
    }finally{write.current=null;if(!controller.signal.aborted)setBusy(false)}
  }
  const pickTarget=kind==='ssh'||kind==='proxy'
  return <section className={styles.settingsReview} aria-label={t(headers[kind])}>
    <h3>{t(headers[kind])}</h3>
    {receipt ? <div className={styles.controlBody} role="status">
      <p>{t(receipt.state==='approval'?'VBR requires a second administrator to approve this change.':receipt.state==='started'?'VBR started an infrastructure session. Run the analyzer after it completes.':'Settings saved. Run the analyzer to verify this check.')}</p>
      {receipt.state==='started'&&<Link href={'/vbr/sessions/'+receipt.id}>{t('View session')} →</Link>}
      {receipt.state==='approval'&&<small>{t('Request ID')} <code>{receipt.id}</code></small>}
      {pickTarget&&<Button variant="outline" size="sm" onClick={()=>reload(v=>v+1)}>{t('Review current settings')}</Button>}
    </div> : error ? <div className={styles.controlBody}><p role="alert">{t(error)}</p><Button size="sm" variant="outline" onClick={()=>reload(v=>v+1)}>{t('Review current settings')}</Button></div>
    : !plan ? <p role="status">{t('Loading…')}</p> : !plan.targets.length ? <p>{t('No eligible changes were found. Run the analyzer to refresh this finding.')}</p>
    : <form className={styles.controlBody} onSubmit={e=>{e.preventDefault();void apply()}}>
      <p>{t(descriptions[kind])}</p>
      {pickTarget&&<label className={styles.passwordField}>{t(kind==='ssh'?'Linux host':'Backup proxy')}
        <select required value={selected} disabled={disabled||busy} onChange={e=>setSelected(e.target.value)}>
          <option value="">{t('Select a target')}</option>{plan.targets.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
        </select></label>}
      {kind==='ssh'&&(plan.keys.length?<label className={styles.passwordField}>{t('SSH key account')}
        <select required value={keyId} disabled={disabled||busy} onChange={e=>setKeyId(e.target.value)}>
          <option value="">{t('Select a saved SSH key account.')}</option>{plan.keys.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
        </select></label>:<p>{t('Add an SSH key account in VBR Credentials Manager, then review this finding again.')}</p>)}
      <Button size="sm" type="submit" disabled={disabled||busy||!canApply}>{t(busy?'Submitting…':'Apply changes')}</Button>
    </form>}
  </section>
}
