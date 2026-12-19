'use client'
// Open Backup UI v1.6.0

import { useI18n } from '@/components/providers/i18n-provider'
import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { Eye, EyeOff } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { platforms, endpoint, azureEndpoint, type Platform, type Row, type Snapshot } from '@/lib/data-sources/model'
import { notifyJobSourceChanged } from '@/lib/job-builder/source-change'
import { sourceMessage } from '@/lib/data-sources/presentation'
import shared from '@/components/vbm-dashboard/vbm-dashboard.module.css'
import styles from './sources.module.css'
import { applicationRequest } from '@/lib/api/application-request'

export type Action = { type: 'add' } | { type: 'edit' | 'remove' | 'connect' | 'disconnect'; row: Row }
export async function sourceRequest<T = Snapshot>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal) {
  const result = await applicationRequest<T>(`/api/administration/data-sources${path}`, { method, signal, ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  window.dispatchEvent(new Event('source-connections-updated'))
  return result
}
function validatedEndpoint(value: string) {
  try { return endpoint(value).url }
  catch { throw Error('Use an HTTP or HTTPS server URL with a port and no path, credentials or query string.') }
}
export function SourceActionDialog({ action, vbrConfigured, onClose, onComplete }: { action: Action; vbrConfigured: boolean; onClose: () => void; onComplete: () => void }) {
  const { t } = useI18n()
  const row = 'row' in action ? action.row : null, router = useRouter()
  const initialType = row?.type ?? (vbrConfigured ? 'vb365' : 'vbr')
  const [method,setMethod]=useState<'password'|'application'>(row?.authMethod || 'password')
  const [pending, setPending] = useState(false), [error, setError] = useState<string | null>(null), [type, setType] = useState<Platform>(initialType), [port, setPort] = useState(String(platforms[initialType].port)), [saved, setSaved] = useState(!!row?.hasCredentials), [show, setShow] = useState(false)
  const title = action.type === 'connect' ? t('Connect to {name}', { name: row?.name || '' }) : t(action.type === 'add' ? 'Add Data Source' : action.type === 'edit' ? 'Edit Data Source' : action.type === 'remove' ? 'Remove Data Source' : 'Disconnect session')
  const descriptions = {
    add: 'Save a platform endpoint, then connect using your credentials.',
    edit: 'Display names are saved on the server. Changing the URL clears saved credentials and requires a new sign-in.',
    remove: 'Remove only this saved connection and its credentials. Backup infrastructure and data are unaffected.',
    connect: 'Authenticate this endpoint and select it for this browser. Credentials are stored encrypted on the application server.',
    disconnect: 'Disconnect this browser session. The saved source and credentials remain available to server-side integrations.',
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (pending) return
    setPending(true); setError(null)
    const form = new FormData(event.currentTarget)
    try {
      if (action.type === 'add') {
        if (type === 'vbr' && vbrConfigured) throw Error('Only one Veeam Backup & Replication server can be configured.')
        const host = String(form.get('host') || '').trim(), value = Number(port)
        if (!host || (type !== 'vbazure' && /[\s/@?#]/.test(host)) || !Number.isInteger(value) || value < 1 || value > 65535) throw Error('Enter a hostname or IP address and a port between 1 and 65535.')
        const hostname = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
        const url = type === 'vbazure' ? azureEndpoint(host, port) : validatedEndpoint(`https://${hostname}:${value}`)
        await sourceRequest('', 'POST', { type, name: String(form.get('name') || ''), url })
      } else if (row) {
        const path = `/${encodeURIComponent(row.id)}`
        if (action.type === 'edit') await sourceRequest(path, 'PATCH', { name: String(form.get('name') || ''), url: validatedEndpoint(String(form.get('url'))) })
        if (action.type === 'remove') await sourceRequest(path, 'DELETE')
        if (action.type === 'disconnect') await sourceRequest(`${path}/disconnect`, 'POST')
        if (action.type === 'connect') {
          const credentials = method === 'application'
            ? { method, clientId:form.get('clientId'), clientSecret:form.get('clientSecret') }
            : { username:form.get('username'), password:form.get('password') }
          await sourceRequest(`${path}/connect`, 'POST', saved ? {} : credentials)
        }
      }
      if (row?.type === 'vbr' && (action.type === 'connect' || row.selected && (
        action.type === 'disconnect' || action.type === 'remove' ||
        action.type === 'edit' && validatedEndpoint(String(form.get('url'))) !== row.url
      ))) notifyJobSourceChanged()
      toast.success(t(action.type === 'add' ? 'Data source saved' : action.type === 'edit' ? 'Data source updated' : action.type === 'remove' ? 'Data source removed' : action.type === 'disconnect' ? 'Browser session disconnected' : 'Data source connected'))
      onComplete(); onClose(); router.refresh()
    } catch (error) { setError(error instanceof Error ? error.message : 'Action failed.') } finally { setPending(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose() }}><DialogContent><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{t(descriptions[action.type])}</DialogDescription></DialogHeader>
    <form className={styles.form} onSubmit={submit}>
      {row && <div className={styles.target}><strong>{row.name}</strong><span>{platforms[row.type].name}</span><span>{row.url}</span></div>}
      {action.type === 'add' && <><label>{t('Platform')}<select aria-label={t('Data source platform')} value={type} disabled={pending} onChange={event => { const value = event.target.value as Platform; setType(value); setPort(String(platforms[value].port)) }}>{Object.entries(platforms).map(([key, value]) => <option key={key} value={key} disabled={key === 'vbr' && vbrConfigured}>{value.name}{key === 'vbr' && vbrConfigured && ` (${t('Configured')})`}</option>)}</select></label><div className={styles.address}><label>{t('Server Address')}<Input name="host" placeholder="backup.example.com" autoComplete="off" required disabled={pending} /></label><label>{t('Port')}<Input aria-label={t('Server port')} type="number" min={1} max={65535} value={port} onChange={event => setPort(event.target.value)} disabled={pending} required /></label></div><p className={styles.hint}>{t('New connections use HTTPS.')}</p></>}
      {action.type === 'edit' && <label>{t('API URL')}<Input name="url" defaultValue={row?.url} required disabled={pending} /></label>}
      {(action.type === 'edit' || action.type === 'add') && <label>{t('Display Name')}<Input name="name" defaultValue={action.type === 'edit' ? row?.name : ''} maxLength={200} placeholder={t('Optional friendly name')} disabled={pending} /></label>}
      {action.type === 'connect' && <>
        {row?.type === 'vbr' && row.managed === 'saved' && <label>{t('Authentication')}<select value={method} disabled={pending} onChange={e=>{
          setShow(false);setSaved(false);setMethod(e.target.value === 'application' ? 'application' : 'password')
        }}>
          <option value="password">{t('Username and password')}</option><option value="application">{t('Application credentials')}</option>
        </select></label>}
        {row?.hasCredentials && <label className={styles.checkbox}><input type="checkbox" checked={saved} disabled={pending || row.managed === 'environment'} onChange={event => {
          setSaved(event.target.checked)
          if (event.target.checked) {setMethod(row.authMethod || 'password');setShow(false)}
        }} />{t('Use saved credentials')}</label>}
        {!saved && row?.managed !== 'environment' && <>
          <label>{t(method==='application' ? 'Client ID':'Username')}<Input key={method} name={method==='application'?'clientId':'username'} defaultValue={method===(row?.authMethod || 'password')?row?.username:''} autoComplete="username" required disabled={pending}/></label>
          <label>{t(method==='application' ? 'Client secret':'Password')}<div className={styles.password}>
            <Input key={method} name={method==='application'?'clientSecret':'password'} type={show?'text':'password'} autoComplete="current-password" required disabled={pending}/>
            <Button type="button" variant="ghost" size="icon" aria-label={t(show?'Hide password':'Show password')} onClick={()=>setShow(!show)}>{show?<EyeOff size={14}/>:<Eye size={14}/>}</Button>
          </div></label>
        </>}
        {row?.managed === 'environment' && !row.hasCredentials && <p>{t('Set this source’s username and password in the server environment before connecting.')}</p>}
      </>}
      {error && <p role="alert" className={styles.error}>{sourceMessage(t, error)}</p>}
      <div className={shared.actions}><Button type="button" variant="outline" disabled={pending} onClick={onClose}>{t('Cancel')}</Button><Button type="submit" variant={action.type === 'remove' ? 'destructive' : 'default'} disabled={pending || (action.type === 'add' && type === 'vbr' && vbrConfigured) || (action.type === 'connect' && row?.managed === 'environment' && !row.hasCredentials)}>{t(pending ? 'Working…' : action.type === 'add' ? 'Add Source' : action.type === 'edit' ? 'Save Changes' : action.type === 'remove' ? 'Remove' : action.type === 'disconnect' ? 'Disconnect' : 'Connect')}</Button></div>
    </form>
  </DialogContent></Dialog>
}
