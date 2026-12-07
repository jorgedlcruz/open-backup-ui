'use client'
// Open Backup UI v1.4.0
import { useRef, useState, type FormEvent } from 'react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Panel } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import { actionSchema, type AnalyzerAction, type ComplianceData, type SecurityCheck, type ScheduleEmail } from '@/lib/security-compliance/model'
import styles from './compliance.module.css'

export type Review = {kind:'analyze';data:ComplianceData} | {kind:'schedule';data:ComplianceData; timing:NonNullable<ComplianceData['schedule']>}
  | {kind:'exclude'|'reset';data:ComplianceData;check:SecurityCheck}
const labels = {analyze:'Run analyzer',schedule:'Save schedule',exclude:'Exclude check',reset:'Include check'}
const descriptions = {
  analyze:'VBR will check the backup infrastructure and product settings. You can follow the scan in Sessions.',
  exclude:'VBR will skip this check in future scans. The underlying configuration will stay as reported.',
  reset:'VBR will include this check again. Run the analyzer to get a new result.',
  schedule:'Choose when VBR runs its daily scan and who receives the results.',
}
export function ActionReview({review,close,onDone}:{review:Review;close:()=>void;onDone:(message:string,session?:string)=>void}) {
  const {t}=useI18n()
  const timing=review.kind==='schedule'?review.timing:null
  const [daily,setDaily]=useState(timing?.daily ?? false),[time,setTime]=useState(timing?.time?.slice(0,5) || '00:00')
  const [mail,setMail]=useState<ScheduleEmail>(timing?.mail ?? {enabled:false,mode:'UseGlobalNotificationSettings',recipients:'',subject:'',onSuccess:true,onWarning:true,onError:true})
  const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[uncertain,setUncertain]=useState(false)
  const lock=useRef(false)
  const submit=async(e:FormEvent)=>{
    e.preventDefault()
    if(lock.current || uncertain) return
    const base = {sourceKey:review.data.sourceKey,confirmed:true as const}
    let action:AnalyzerAction
    if(review.kind==='schedule') action={...base,action:'schedule',daily,time,mail,expectedVersion:review.timing.version}
    else if(review.kind==='analyze') action={...base,action:'analyze'}
    else if(review.kind==='exclude') action={...base,action:'exclude',id:review.check.id,expectedStatus:review.check.status,reason}
    else action={...base,action:'reset',id:review.check.id,expectedStatus:review.check.status}
    const valid=actionSchema.safeParse(action)
    if(!valid.success){setError('Check the time, recipients and notification settings before saving.');return}
    lock.current=true;setBusy(true);setError('')
    try {
      const result=await applicationRequest<{sessionId?:string}>('/api/vbr/security-compliance',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(valid.data)})
      const messages={analyze:'Security scan started.',schedule:'Analyzer schedule saved.',exclude:'Check excluded from future scans.',reset:'Check included in the analyzer.'}
      onDone(messages[review.kind],result.sessionId)
    } catch(err){
      setError(err instanceof Error?err.message:'Could not confirm the analyzer action.')
      if(err instanceof Error && (('uncertain' in err && err.uncertain) || ('kind' in err && err.kind==='network'))) setUncertain(true)
    } finally {lock.current=false;setBusy(false)}
  }
  return <Panel title={review.kind==='schedule'?'Analyzer schedule':labels[review.kind]}><form className={styles.form} onSubmit={submit}>
    <p>{t(descriptions[review.kind])}</p>
    <dl className={styles.facts}><div><dt>{t('Backup server')}</dt><dd>{review.data.source}</dd></div>{'check' in review && <div><dt>{t('Check')}</dt><dd>{review.check.bestPractice}</dd></div>}</dl>
    {review.kind==='exclude' && <label>{t('Reason (optional)')}<textarea maxLength={1024} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
    {review.kind==='schedule' && <fieldset disabled={busy}>
      <label className={styles.checkbox}><input type="checkbox" checked={daily} onChange={e=>setDaily(e.target.checked)}/>{t('Run a daily scan')}</label>
      {daily && <label>{t('Backup server local time')}<input type="time" required value={time} onChange={e=>setTime(e.target.value)}/></label>}
      <label className={styles.checkbox}><input type="checkbox" checked={mail.enabled} onChange={e=>setMail({...mail,enabled:e.target.checked})}/>{t('Email scan results')}</label>
      {mail.enabled && <><label>{t('Recipients (separate with semicolons)')}<input required maxLength={2048} value={mail.recipients} onChange={e=>setMail({...mail,recipients:e.target.value})}/></label>
        <label>{t('Notification settings')}<select value={mail.mode} onChange={e=>setMail({...mail,mode:e.target.value as ScheduleEmail['mode']})}><option value="UseGlobalNotificationSettings">{t('Use global settings')}</option><option value="UseCustomNotificationSettings">{t('Use custom settings')}</option></select></label>
        {mail.mode==='UseCustomNotificationSettings' && <><label>{t('Subject')}<input required maxLength={512} value={mail.subject} onChange={e=>setMail({...mail,subject:e.target.value})}/></label>
          <div className={styles.buttons}>{(['onSuccess','onWarning','onError'] as const).map((key,i)=><label className={styles.checkbox} key={key}><input type="checkbox" checked={mail[key]} onChange={e=>setMail({...mail,[key]:e.target.checked})}/>{t(['Success','Warning','Error'][i])}</label>)}</div></>}
      </>}
    </fieldset>}
    {error && <p role="alert">{t(error)}</p>}
    <div className={styles.buttons}><Button type="submit" disabled={busy || uncertain}>{t(busy?'Submitting…':labels[review.kind])}</Button><Button variant="outline" type="button" onClick={close} disabled={busy}>{t('Cancel')}</Button></div>
  </form></Panel>
}
