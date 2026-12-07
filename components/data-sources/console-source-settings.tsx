'use client'
// Open Backup UI v1.4.0
import { useEffect, useState, type FormEvent } from 'react'
import { Database, KeyRound, LogIn, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/components/providers/i18n-provider'
import styles from './console-session.module.css'

type Method = 'password' | 'application'
type Session = {
  source: {id:string; name:string; url:string} | null
  identity: {method:Method; kind:string; clientId?:string; username?:string; expiresAt:number} | null
}

export function ConsoleSourceSettings({entry=false}:{entry?:boolean}) {
  const {t} = useI18n()
  const [session,setSession] = useState<Session|null>(null)
  const [method,setMethod] = useState<Method>('password')
  const [edit,setEdit] = useState(false)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  useEffect(()=>{
    const abort = new AbortController()
    fetch('/api/console/session',{signal:abort.signal,cache:'no-store'}).then(async reply=>{
      if(!reply.ok) throw Error()
      const data:Session = await reply.json()
      if(!abort.signal.aborted) {setSession(data);setMethod(data.identity?.method || 'password')}
    }).catch(()=>{if(!abort.signal.aborted)setError('The VBR server could not be reached.')})
    return ()=>abort.abort()
  },[])

  async function signIn(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if(busy || !session?.source) return
    const form=new FormData(event.currentTarget)
    setError('');setBusy(true)
    try {
      const credentials = method==='application'
        ? {clientId:form.get('identifier'),clientSecret:form.get('secret')}
        : {username:form.get('identifier'),password:form.get('secret')}
      const reply=await fetch('/api/console/session',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({method,sourceId:session.source.id,...credentials})})
      if(!reply.ok) {
        const issue=await reply.json().catch(()=>null)
        throw Error(issue?.error || 'Sign-in failed')
      }
      // Discard the old identity's React tree and its in-memory client caches.
      window.location.replace('/overview')
    }catch(cause){setError(cause instanceof Error ? cause.message : 'Sign-in failed');setBusy(false)}
  }
  async function signOut(){
    setBusy(true);setError('')
    try{
      const reply=await fetch('/api/console/session',{method:'DELETE',cache:'no-store'})
      if(!reply.ok)throw Error()
      window.location.replace('/connect')
    }catch{setError('The VBR server could not be reached.');setBusy(false)}
  }
  const present=!!session?.identity
  const formVisible=!!session?.source && (!present || edit || entry)
  const box=<section className={styles.card} aria-label={t('Console sign-in')}>
    <div className={styles.header}><KeyRound aria-hidden="true" size={20}/><h2>{t('Console sign-in')}</h2></div>
    {session?.source && <div className={styles.source}><Database size={18}/><div><strong>{session.source.name}</strong><small>{session.source.url}</small></div></div>}
    {!session && !error && <p role="status">{t('Loading…')}</p>}
    {session && !session.source && <p>{t('Configure a VBR data source on the server to enable sign-in.')}</p>}
    {session?.identity && <div className={styles.current}><span>{t('Signed in as')}</span><strong>{session.identity.clientId || session.identity.username}</strong></div>}
    {formVisible && <form key={method} onSubmit={signIn} className={styles.form}>
      <label>{t('Authentication')}<select value={method} disabled={busy} onChange={e=>{setMethod(e.target.value as Method);setError('')}}>
        <option value="password">{t('Username and password')}</option><option value="application">{t('Application credentials')}</option>
      </select></label>
      <label>{t(method==='application' ? 'Client ID':'Username')}<Input name="identifier" required autoComplete="username" spellCheck={false} disabled={busy}/></label>
      <label>{t(method==='application' ? 'Client secret':'Password')}<Input type="password" name="secret" required autoComplete="current-password" disabled={busy}/></label>
      <div className={styles.actions}><Button disabled={busy} type="submit"><LogIn size={15}/>{t('Sign in')}</Button>{edit && !entry && <Button variant="outline" type="button" disabled={busy} onClick={()=>{setEdit(false);setError('')}}>{t('Cancel')}</Button>}</div>
    </form>}
    {!formVisible && present && <div className={styles.actions}><Button size="sm" variant="outline" onClick={()=>setEdit(true)}>{t('Switch account')}</Button>
      <Button size="sm" variant="ghost" onClick={signOut} disabled={busy}><LogOut size={14}/>{t('Sign out')}</Button></div>}
    {error && <p role="alert">{t(error)}</p>}
  </section>
  return entry ? <main className={styles.entry}><div><p className={styles.brand}>Open Backup UI</p>{box}</div></main> : box
}
