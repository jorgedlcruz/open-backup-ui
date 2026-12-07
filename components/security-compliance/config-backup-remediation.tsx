'use client'
// Open Backup UI v1.4.0
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Settings2 } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { applicationRequest } from '@/lib/api/application-request'
import { isConfigBackupCheck, type ConfigBackupReview } from '@/lib/security-compliance/config-backup-review'
import type { SecurityCheck } from '@/lib/security-compliance/model'
import styles from './compliance.module.css'

type Props = { check: SecurityCheck; sourceKey: string; disabled: boolean; onApplied: () => void }
const endpoint = '/api/vbr/security-compliance/remediation'

export function ConfigBackupRemediation(props: Props) {
  if (props.check.status !== 'Violation' || !isConfigBackupCheck(props.check.type)) return null
  return <SettingsReview key={props.check.id + props.sourceKey} {...props}/>
}

function SettingsReview({check, sourceKey, disabled, onApplied}: Props) {
  const {t} = useI18n()
  const passwordField = useId()
  const [review, setReview] = useState<ConfigBackupReview | null>(null)
  const [passwordId, setPasswordId] = useState('')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => { if (review) heading.current?.focus() }, [review])

  function close() {
    setReview(null)
    requestAnimationFrame(() => trigger.current?.focus())
  }

  async function load() {
    if (disabled || request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const query = new URLSearchParams({id:check.id, sourceKey})
      const next = await applicationRequest<ConfigBackupReview>(endpoint+'?'+query, {signal:controller.signal})
      if (controller.signal.aborted) return
      setReview(next)
      setPasswordId(next.passwords.find(password => password.id === next.passwordId)?.id || '')
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load configuration backup settings.')
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const changes = [
    review?.enableBackup && 'Enable configuration backup',
    review?.enableSchedule && 'Enable the configuration backup schedule',
    review?.enableEncryption && 'Encrypt configuration backups',
  ].filter((change): change is string => typeof change === 'string')
  const canApply = review?.ready && changes.length > 0 && (!review.enableEncryption || review.passwords.some(password => password.id === passwordId))

  async function apply(event: FormEvent) {
    event.preventDefault()
    if (disabled || request.current || !review || !canApply) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await applicationRequest<{updated: boolean}>(endpoint, {
        method: 'POST', headers: {'Content-Type':'application/json'}, signal:controller.signal,
        body: JSON.stringify({id:check.id, sourceKey, version:review.version, expectedStatus:'Violation', confirmed:true,
          ...(review.enableEncryption ? {passwordId} : {})}),
      })
      if (controller.signal.aborted) return
      if (!result?.updated) throw new Error('VBR did not confirm the configuration change. Review the current settings.')
      setSaved(true)
      onApplied()
    } catch (cause) {
      if (controller.signal.aborted) return
      close()
      setError(cause instanceof Error ? cause.message : 'VBR did not confirm the configuration change. Review the current settings.')
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <section className={styles.settingsReview} aria-label={t('Configuration backup')}>
    {saved ? <p role="status">{t('Configuration backup settings saved. Run the analyzer to verify this check.')}</p>
      : review ? <form onSubmit={apply}>
        <h3 ref={heading} tabIndex={-1}>{t('Review configuration backup settings')}</h3>
        {!review.ready ? <p>{t(review.enableEncryption && review.passwords.length === 0
          ? 'A saved encryption password is required. Review Password Manager in VBR.'
          : 'Complete the configuration steps in VBR, then run the analyzer.')}</p>
        : changes.length === 0 ? <p>{t('The requested settings are already enabled. Run the analyzer to verify this check.')}</p>
        : <><ul>{changes.map(change => <li key={change}>{t(change)}</li>)}</ul>
          {review.enableEncryption && <div className={styles.passwordField}><label htmlFor={passwordField}>{t('Encryption password')}</label>
            <select required id={passwordField} value={passwordId} disabled={disabled || busy} onChange={event=>setPasswordId(event.target.value)}>
              <option value="">{t('Select a saved password')}</option>
              {review.passwords.map(password=><option key={password.id} value={password.id}>{password.name}</option>)}
            </select></div>}
        </>}
        <div className={styles.buttons}>
          {review.ready && changes.length > 0 && <Button type="submit" size="sm" disabled={disabled || busy || !canApply}>{t(busy?'Submitting…':'Apply changes')}</Button>}
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={close}>{t('Close')}</Button>
        </div>
      </form>
      : <div className={styles.buttons}><Button ref={trigger} type="button" size="sm" variant="outline" disabled={disabled || busy} onClick={load}>
        <Settings2 size={15} aria-hidden/>{t(busy?'Loading…':'Review configuration backup settings')}</Button></div>}
    {error && <p role="alert">{t(error)}</p>}
  </section>
}
