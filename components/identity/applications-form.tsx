'use client'
// Open Backup UI v1.4.0
import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/components/providers/i18n-provider'
import { Panel } from '@/components/investigation/shared'
import type { Registration, RegistrationAction, RegistrationList, RegistrationResult } from '@/lib/identity/applications'
import { ApplicationError, applicationsRequest, needsOperator, registrationOperationId } from './applications-request'
import { CopyValue, OperatorAccess } from './applications-access'
import styles from './applications.module.css'

export type ApplicationFlow={action:'create'}|{action:'edit'|'remove'|'rotate';app:Registration}
export function flowLabel(flow:ApplicationFlow) {
  if (flow.action==='create') return 'New application'
  if (flow.action==='edit') return 'Edit application'
  if (flow.action==='remove') return 'Remove application'
  return flow.app.secretDetails ? 'Rotate secret' : 'Generate secret'
}
function defaultExpiration() {
  const date=new Date(),day=date.getUTCDate()
  date.setUTCDate(1);date.setUTCMonth(date.getUTCMonth()+6)
  const last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate()
  date.setUTCDate(Math.min(day,last))
  return date.toISOString()
}

export function ApplicationForm({flow,data,onClose}:{flow:ApplicationFlow;data:RegistrationList;onClose:(message?:string,focusId?:string)=>void}) {
  const {t,formatDate}=useI18n(), app=flow.action==='create' ? null : flow.app
  const metadata=flow.action==='create' || flow.action==='edit', issue=flow.action==='create' || flow.action==='rotate'
  const [name,setName]=useState(app?.name || ''), [description,setDescription]=useState(app?.description || '')
  const [ids,setIds]=useState<string[]>(app?.roles.map(role=>role.id) || [])
  const [expiry,setExpiry]=useState('six'),[custom,setCustom]=useState(''),[defaultDate]=useState(defaultExpiration)
  const [review,setReview]=useState(flow.action==='remove'),[access,setAccess]=useState(data.canManage),[busy,setBusy]=useState(false)
  const [error,setError]=useState<ApplicationError|null>(null),[result,setResult]=useState<RegistrationResult|null>(null)
  const pending=useRef<AbortController|null>(null),heading=useRef<HTMLHeadingElement>(null),nameInput=useRef<HTMLInputElement>(null)
  useEffect(()=>()=>pending.current?.abort(),[])
  useEffect(()=>{
    if(!review && !result && nameInput.current) nameInput.current.focus()
    else heading.current?.focus()
  },[review,result])
  const roles=[...data.roles,...(app?.roles ?? []).filter(r=>!data.roles.some(option=>option.id===r.id))]
  const selected=roles.filter(r=>ids.includes(r.id)), category=selected[0]?.isBuiltIn
  const date=expiry==='six' ? new Date(defaultDate) : new Date(custom)
  const validDate=Number.isFinite(date.valueOf()) && date.valueOf()>Date.now()
  const valid=(!metadata || (!!name.trim() && ids.length>0 && new Set(selected.map(r=>r.isBuiltIn)).size===1)) && (!issue || validDate)
  const title=t(flowLabel(flow)), confirm=flow.action==='create' ? t('Create application') : flow.action==='edit' ? t('Save changes') : title
  async function submit() {
    if(!access || !valid || pending.current || error?.reconcile) return
    const common={sourceKey:data.sourceKey,operationId:registrationOperationId()}
    let action:RegistrationAction
    if(flow.action==='create') action={...common,action:'create',name:name.trim(),description,roleIds:ids,expirationTime:date.toISOString()}
    else {
      const target={...common,id:flow.app.id,expectedRevision:flow.app.revision}
      if(flow.action==='remove')action={...target,action:'remove'}
      else if(flow.action==='rotate')action={...target,action:'rotate',expirationTime:date.toISOString()}
      else action={...target,action:'edit',name:name.trim(),description,roleIds:ids}
    }
    const controller=new AbortController();pending.current=controller;setError(null);setBusy(true)
    try {
      const outcome=await applicationsRequest<RegistrationResult>('',controller.signal,action)
      if(controller.signal.aborted)return
      if(!outcome.id || (app && outcome.id !== app.id))
        throw new ApplicationError('Refresh the application list to check whether VBR applied the change.',502,undefined,true,app?.id)
      if(issue){
        if(!outcome.clientId || !outcome.secret)
          throw new ApplicationError('Refresh the application list to check whether VBR applied the change.',502,undefined,true,outcome.id)
        setResult(outcome)
      } else onClose(flow.action==='remove' ? 'Application removed.' : 'Application updated.',flow.action==='remove' ? undefined : outcome.id)
    }catch(failure){
      if(controller.signal.aborted)return
      const err=failure instanceof ApplicationError ? failure : new ApplicationError('Refresh the application list to check whether VBR applied the change.',0,undefined,true)
      setError(err);if(needsOperator(err))setAccess(false)
    }finally{pending.current=null;if(!controller.signal.aborted)setBusy(false)}
  }
  if(result)return <Panel title="Application credentials"><div className={styles.form} data-ph-no-capture>
    <h2 ref={heading} tabIndex={-1}><Check size={18}/>{name || app?.name}</h2>
    <p>{t('Copy the client secret now. VBR displays it once.')}</p>
    <CopyValue label="Client ID" value={result.clientId!}/><CopyValue label="Client secret" value={result.secret!}/>
    {result.expirationTime && <p>{t('Expires')} · {formatDate(result.expirationTime,{dateStyle:'long',timeStyle:'short'})}</p>}
    <div className={styles.buttons}><Button onClick={()=>onClose(undefined,result.id)}>{t('Finish')}</Button></div>
  </div></Panel>
  return <div className={styles.editor}>
    <div className={styles.rail} aria-label={t('Steps')}>
      {(flow.action==='remove' ? ['Review'] : ['Configuration','Review',...(issue ? ['Credentials'] : [])]).map((step,i)=>
        <span key={step} aria-current={(step==='Review' && review) || (step==='Configuration' && !review) ? 'step' : undefined}><b>{i+1}</b>{t(step)}</span>)}
    </div>
    <Panel title={review ? 'Review' : 'Configuration'}><div className={styles.form}>
      {(review || app) && <h2 ref={heading} tabIndex={-1}>{name || app?.name}</h2>}
      {!review ? <form onSubmit={e=>{e.preventDefault();if(valid){setError(null);setReview(true)}}} className={styles.stack}>
        {metadata && <>
          <label>{t('Name')}<Input ref={nameInput} value={name} required maxLength={512} onChange={e=>setName(e.target.value)}/></label>
          <label>{t('Description')}<Textarea rows={2} value={description} onChange={e=>setDescription(e.target.value)}/></label>
          <fieldset><legend>{t('Assigned roles')}</legend><p className={styles.hint}>{t('Choose built-in roles or custom roles for this application.')}</p>
            <div className={styles.choices}>{roles.map(role=>{
              const checked=ids.includes(role.id),disabled=!checked && ((ids.length>0 && category!==role.isBuiltIn) || !data.roles.some(r=>r.id===role.id))
              return <label key={role.id}><input type="checkbox" checked={checked} disabled={disabled}
                onChange={()=>setIds(values=>checked ? values.filter(id=>id!==role.id) : [...values,role.id])}/>
                <span><strong>{role.name}</strong>{role.description && <small>{role.description}</small>}</span>
                <small>{t(role.isBuiltIn ? 'Built-in' : 'Custom')}</small></label>
            })}</div>
          </fieldset>
        </>}
        {issue && <fieldset><legend>{t('Secret lifetime')}</legend><div className={styles.fields}><label>{t('Expires after')}
          <select aria-label={t('Expires after')} value={expiry} onChange={e=>setExpiry(e.target.value)}><option value="six">{t('6 months')}</option><option value="custom">{t('Custom date')}</option></select></label>
          {expiry==='custom' && <label>{t('Local expiration time')}<Input type="datetime-local" required value={custom} onChange={e=>setCustom(e.target.value)}/></label>}</div>
          {expiry==='custom' && custom && !validDate && <p role="alert">{t('Choose a secret expiration in the future.')}</p>}
        </fieldset>}
        <div className={styles.buttons}><Button variant="outline" type="button" onClick={()=>onClose()}>{t('Cancel')}</Button>
          <Button type="submit" disabled={!valid}>{t('Review')}<ArrowRight size={14}/></Button></div>
      </form> : <>
        <dl className={styles.facts}><dt>{t('VBR source')}</dt><dd>{data.sourceName}</dd>
          {app && <><dt>{t('Client ID')}</dt><dd>{app.clientId}</dd></>}
          {metadata && <><dt>{t('Assigned roles')}</dt><dd>{selected.map(r=>r.name).join(', ')}</dd>{description && <><dt>{t('Description')}</dt><dd>{description}</dd></>}</>}
          {issue && <><dt>{t('Secret expires')}</dt><dd>{validDate ? formatDate(date,{dateStyle:'long',timeStyle:'short'}) : t('Choose a secret expiration in the future.')}</dd></>}
        </dl>
        {flow.action==='remove' && <p className={styles.warning}>{t('Removing this application revokes its client credentials.')}</p>}
        {flow.action==='rotate' && app?.secretDetails && <p className={styles.warning}>{t('Rotating the secret immediately invalidates the current secret.')}</p>}
        {error && <p role="alert" className={styles.warning}>{t(error.message)}</p>}
        {error?.reconcile ? <div className={styles.buttons}><Button onClick={()=>onClose(error.message,error.id || app?.id)}>{t('Review application list')}</Button></div> : <>
          {!access && <OperatorAccess sourceKey={data.sourceKey} sourceName={data.sourceName} onAuthorized={()=>{setAccess(true);setError(null)}}/>}
          <div className={styles.buttons}><Button disabled={busy} variant="outline" onClick={()=>flow.action==='remove' ? onClose() : (setError(null),setReview(false))}>
            <ArrowLeft size={14}/>{t(flow.action==='remove' ? 'Cancel' : 'Back')}</Button>
            <Button disabled={!access || busy || !valid} variant={flow.action==='remove' ? 'destructive' : 'default'} onClick={submit}>
              {issue && <KeyRound size={14}/>} {confirm}</Button></div>
        </>}
      </>}
    </div></Panel>
  </div>
}
