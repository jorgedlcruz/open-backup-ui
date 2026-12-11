'use client'
// Open Backup UI v1.5.0
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import type { SecurityCheck } from '@/lib/security-compliance/model'
import { isPasswordFinding, type PasswordReview } from '@/lib/security-compliance/passwords-review'
import styles from './compliance.module.css'

type Props = {check:SecurityCheck;sourceKey:string;disabled:boolean;onApplied:()=>void}
const endpoint='/api/vbr/security-compliance/passwords'
const unknownResult='VBR did not confirm the password change. Verify the selected record before retrying.'
export function PasswordRemediation(props:Props) {
  if (props.check.status !== 'Violation' || !isPasswordFinding(props.check.type)) return null
  return <PasswordEditor key={props.sourceKey+props.check.id} {...props}/>
}
function PasswordEditor({check,sourceKey,disabled,onApplied}:Props) {
  const {t}=useI18n()
  const [review,setReview]=useState<PasswordReview|null>(null)
  const [selection,select]=useState('')
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const request=useRef<AbortController|null>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const field=useRef<HTMLSelectElement>(null)
  useEffect(()=>()=>request.current?.abort(),[])
  useEffect(()=>{if(review) field.current?.focus()},[review])
  const chosen=review?.choices.find(row=>row.kind+'/'+row.id === selection)
  function close() {
    setReview(null);select('')
    requestAnimationFrame(()=>trigger.current?.focus())
  }
  async function open() {
    if (disabled || request.current) return
    const controller=new AbortController()
    request.current=controller;setBusy(true);setError('');setMessage('')
    try {
      const data=await applicationRequest<PasswordReview>(endpoint+'?'+new URLSearchParams({id:check.id,sourceKey}),{signal:controller.signal})
      if (!controller.signal.aborted) setReview(data)
    } catch(e) {
      if (!controller.signal.aborted) setError(e instanceof Error?e.message:'Invalid analyzer request.')
    } finally {request.current=null;if(!controller.signal.aborted)setBusy(false)}
  }
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!review || !chosen || disabled || request.current) return
    const form=event.currentTarget
    const data=new FormData(form)
    if (data.get('replacement') !== data.get('confirmation')) {setError('The passwords do not match.');return}
    const controller=new AbortController()
    request.current=controller;setBusy(true);setError('')
    const payload=JSON.stringify({id:check.id,sourceKey,recordId:chosen.id,kind:chosen.kind,ticket:review.ticket,password:data.get('replacement'),confirmed:true})
    form.reset()
    try {
      const result=await applicationRequest<{updated:boolean}>(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,body:payload})
      if (controller.signal.aborted) return
      if (!result.updated) throw Error(unknownResult)
      setMessage('Password record updated. Run the analyzer to verify this finding.')
      onApplied()
    } catch(e) {
      if (!controller.signal.aborted) setError(e instanceof ApplicationRequestError && e.kind !== 'network' ? e.message : unknownResult)
    } finally {
      request.current=null
      if (!controller.signal.aborted) {setBusy(false);close()}
    }
  }
  return <section className={styles.settingsReview} aria-label={t('Password records')}>
    {message && <p role="status">{t(message)}</p>}
    {!review ? <Button ref={trigger} size="sm" variant="outline" disabled={busy||disabled} onClick={open}>{t(busy?'Loading…':'Review password records')}</Button> :
      <form onSubmit={save} className="ph-no-capture">
        <h3>{t('Review password records')}</h3>
        <p>{t('VBR reports this finding across records. Choose a record you have identified for a password change.')}</p>
        {check.type==='PasswordsRotation' && <p>{t('The date shown is the last encryption password change. Review cloud credentials in VBR.')}</p>}
        {review.choices.length ? <label className={styles.passwordField}>{t('Password record')}
          <select ref={field} required value={selection} disabled={busy||disabled} onChange={event=>{select(event.target.value);setError('')}}>
            <option value="">{t('Select a record')}</option>
            {(['encryption','credential'] as const).map(kind=>{
              const choices=review.choices.filter(item=>item.kind===kind)
              return choices.length ? <optgroup key={kind} label={t(kind==='encryption'?'Encryption passwords':'Datacenter credentials')}>
                {choices.map(row=><option key={row.id} value={kind+'/'+row.id}>{row.name} · {row.id.slice(0,8)}{row.modified && ' · '+row.modified.slice(0,10)}</option>)}
              </optgroup> : null
            })}
          </select></label> : <p>{t('No editable password records were returned.')}</p>}
        {chosen && <fieldset className={styles.passwordField} key={selection} disabled={busy||disabled}>
          <p>{t(chosen.kind==='encryption'?'VBR uses the new password on the next job run. Keep the previous password available for recovery.':
            'Change the password on the account first, then update the copy VBR uses to connect.')}</p>
          <label>{t('New password')}<Input required type="password" autoComplete="new-password" name="replacement" maxLength={4096}/></label>
          <label>{t('Confirm new password')}<Input required type="password" autoComplete="new-password" name="confirmation" maxLength={4096}/></label>
        </fieldset>}
        <div className={styles.buttons}>
          {chosen && <Button type="submit" size="sm" disabled={busy||disabled}>{t('Update selected password')}</Button>}
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={close}>{t('Close')}</Button>
        </div>
      </form>}
    {error && <p role="alert">{t(error)}</p>}
  </section>
}
