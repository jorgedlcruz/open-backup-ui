'use client'
// Open Backup UI v1.4.0
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Copy, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/components/providers/i18n-provider'
import { applicationsRequest } from './applications-request'
import styles from './applications.module.css'

export function OperatorAccess({sourceKey,sourceName,onAuthorized}:{sourceKey:string;sourceName:string;onAuthorized:()=>void}) {
  const {t}=useI18n(), [user,setUser]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  const pending=useRef<AbortController|null>(null)
  useEffect(()=>()=>pending.current?.abort(),[])
  async function login(e:FormEvent) {
    e.preventDefault()
    if(pending.current || !user.trim() || !password) return
    const controller=new AbortController();pending.current=controller;setError('');setBusy(true)
    try {
      const result=await applicationsRequest<{authorized:boolean}>('',controller.signal,{action:'authorize',sourceKey,username:user.trim(),password})
      if(!controller.signal.aborted && result.authorized) onAuthorized()
    } catch(failure) {if(!controller.signal.aborted)setError(failure instanceof Error ? failure.message : 'Sign-in failed')}
    finally{pending.current=null;if(!controller.signal.aborted){setPassword('');setBusy(false)}}
  }
  return <form onSubmit={login} className={styles.access} aria-label={t('VBR administrator sign-in')}>
    <h2><KeyRound size={16}/>{t('VBR administrator sign-in')}</h2><p>{t('Sign in to {source} with a VBR Backup Administrator account.',{source:sourceName})}</p>
    <div className={styles.fields}><label>{t('Username')}<Input required autoComplete="username" value={user} onChange={e=>setUser(e.target.value)}/></label>
      <label>{t('Password')}<Input required type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label></div>
    {error && <p role="alert">{t(error)}</p>}<Button type="submit" disabled={busy || !user.trim() || !password}>{t('Sign in')}</Button>
  </form>
}

export function CopyValue({label,value}:{label:string;value:string}) {
  const {t}=useI18n(), input=useRef<HTMLInputElement>(null), [feedback,setFeedback]=useState('')
  async function copy() {
    try {await navigator.clipboard.writeText(value);setFeedback(t('Copied'))}
    catch {input.current?.focus();input.current?.select();setFeedback(t('Copy the selected value.'))}
  }
  return <div className={styles.copy}><label>{t(label)}<Input ref={input} readOnly autoComplete="off" spellCheck={false} value={value}/></label>
    <Button size="sm" variant="outline" type="button" onClick={copy} aria-label={t('Copy')+' '+t(label)}><Copy size={14}/>{t('Copy')}</Button>
    {feedback && <span role="status">{feedback}</span>}</div>
}
