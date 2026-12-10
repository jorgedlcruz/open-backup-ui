// Open Backup UI v1.5.0
import { useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/components/providers/i18n-provider'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import type { Option, RegistrationOptions } from '@/lib/inventory-catalog/registration'
import builder from '@/components/job-builder/builder.module.css'
import styles from './registration.module.css'

type Props = {
  proxmox?: {load: () => Promise<Pick<RegistrationOptions, 'sourceKey' | 'credentials'>>}
  sourceKey: string
  busy: boolean
  onBusyChange: (busy:boolean)=>void
  onSaved: (account:Option)=>void
  onRefresh: (accounts:Option[])=>void
  onCancel: ()=>void
}

export function InventoryCredentialForm({sourceKey,busy,onBusyChange,onSaved,onRefresh,onCancel,proxmox}:Props) {
  const {t}=useI18n()
  const pending=useRef(false)
  const [error,setError]=useState('')
  const [uncertain,setUncertain]=useState(false)
  const [directRoot,setDirectRoot]=useState(false)
  const [elevate,setElevate]=useState(false)
  const rootHintId=useId()

  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || uncertain) return
    const fields=new FormData(event.currentTarget)
    const username=String(fields.get('username') ?? '').trim()
    const password=String(fields.get('password') ?? '')
    const description=String(fields.get('description') ?? '').trim()
    if (!username || !password) { setError(t('Enter a username and password.')); return }
    pending.current=true
    onBusyChange(true)
    setError('')
    try {
      const result=await applicationRequest<{credential:Option}>('/api/vbr/inventory-catalog/register/credentials',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({sourceKey,username,password,...(description?{description}:{}),
          ...(proxmox ? { platform:'proxmox', sshPort:Number(fields.get('sshPort')), elevate:username!=='root' && fields.has('elevate') } : {})}),
      })
      if (!result?.credential?.id || !result.credential.name) throw new Error()
      onSaved(result.credential)
    } catch (cause) {
      if (cause instanceof ApplicationRequestError && cause.kind!=='network' && cause.status<500 && !('uncertain' in cause && cause.uncertain)) {
        setError(t(cause.message))
      } else {
        setUncertain(true)
        setError(t('Refresh saved credentials before trying again. VBR may have saved the account.'))
      }
    } finally {
      pending.current=false
      onBusyChange(false)
    }
  }

  async function refresh() {
    if (pending.current) return
    pending.current=true
    onBusyChange(true)
    try {
      const options=await (proxmox ? proxmox.load() : applicationRequest<RegistrationOptions>('/api/vbr/inventory-catalog/register?family=vmware'))
      if (options.sourceKey!==sourceKey) throw new Error(t('The selected data source has changed.'))
      onRefresh(options.credentials)
    } catch (cause) {
      setError(cause instanceof Error ? t(cause.message) : t('Unable to load saved credentials.'))
    } finally {
      pending.current=false
      onBusyChange(false)
    }
  }

  return <form aria-label={t('Add credentials')} onSubmit={save} className={styles.credentialEditor+' ph-no-capture'}>
    {!uncertain && <fieldset className={builder.fields+' '+styles.fields} disabled={busy}>
      <label className={builder.field}><span>{t('Username')}</span>
        <input autoFocus required name="username" maxLength={256} autoComplete="off" autoCapitalize="none" spellCheck={false}
          onChange={proxmox ? event=>{
            const root=event.target.value.trim()==='root'
            setDirectRoot(root)
            if (root) setElevate(false)
          } : undefined}/>
      </label>
      <label className={builder.field}><span>{t('Password')}</span>
        <input required name="password" type="password" maxLength={4096} autoComplete="new-password"/>
      </label>
      {proxmox && <>
        <label className={builder.field}><span>{t('SSH port')}</span>
          <input required type="number" name="sshPort" min={1} max={65535} defaultValue={22}/>
        </label>
        <div>
          <label className={builder.toggle}><input type="checkbox" name="elevate" disabled={directRoot} checked={elevate && !directRoot}
            onChange={event=>setElevate(event.target.checked)} aria-describedby={directRoot ? rootHintId : undefined}/>{t('Elevate account with sudo')}</label>
          {directRoot && <small className={styles.credentialHint} id={rootHintId}>{t('Root connects directly over SSH.')}</small>}
        </div>
      </>}
      <label className={builder.field+' '+builder.wide}><span>{t('Description')} <small>({t('Optional')})</small></span>
        <input name="description" maxLength={1024} autoComplete="off"/>
      </label>
    </fieldset>}
    {error && <div role="alert" className={styles.formError}>{error}</div>}
    <div className={styles.credentialActions}>
      {uncertain ? <Button type="button" size="sm" disabled={busy} onClick={refresh}>{t('Refresh saved credentials')}</Button>
        : <Button type="submit" size="sm" disabled={busy}>{busy?t('Saving…'):t('Save credentials')}</Button>}
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>{t('Cancel')}</Button>
    </div>
  </form>
}

export { InventoryCredentialForm as VmwareCredentialForm }
