'use client'
// Open Backup UI v1.5.0
import { useEffect, useState, type FormEvent } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Panel } from '@/components/investigation/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { applicationRequest } from '@/lib/api/application-request'
import { cacheRefreshMinutes, DEFAULT_CACHE_MINUTES, MAX_CACHE_MINUTES, MIN_CACHE_MINUTES, type CacheSettings } from '@/lib/cache/settings'
import ops from '@/components/operations/operations.module.css'
import styles from './settings.module.css'

const endpoint = '/api/settings/cache'
const presets = [15, 30, DEFAULT_CACHE_MINUTES, 120, 240, 1440]

export function CacheSettingsPage() {
  const { t, formatNumber } = useI18n()
  const [stored, setStored] = useState<number | null>(null)
  const [choice, setChoice] = useState(String(DEFAULT_CACHE_MINUTES))
  const [custom, setCustom] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const minutes = Number(choice === 'custom' ? custom : choice)
  const valid = cacheRefreshMinutes.safeParse(minutes).success

  useEffect(() => {
    const controller = new AbortController()
    applicationRequest<CacheSettings>(endpoint, { signal: controller.signal }).then(({ refreshMinutes }) => {
      if (controller.signal.aborted) return
      setStored(refreshMinutes)
      setChoice(presets.includes(refreshMinutes) ? String(refreshMinutes) : 'custom')
      setCustom(String(refreshMinutes))
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not read the cache settings.')
    })
    return () => controller.abort()
  }, [attempt])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!valid || saving || stored === null || minutes === stored) return
    setSaving(true)
    setSaved(false)
    setError('')
    try {
      const updated = await applicationRequest<CacheSettings>(endpoint, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshMinutes: minutes }),
      })
      setStored(updated.refreshMinutes)
      setSaved(true)
      window.dispatchEvent(new CustomEvent('cache-settings-changed', { detail: updated }))
      try { localStorage.setItem('cache-settings-changed', String(updated.refreshMinutes)) }
      catch { /* Browsers can disable cross-tab notifications. The server has saved the setting. */ }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the cache settings.')
    } finally {
      setSaving(false)
    }
  }

  return <div className={ops.console}>
    <header className={ops.header}><div><h1>{t('Data cache')}</h1>
      <p>{t('Choose how long reporting views reuse data from connected sources.')}</p></div></header>
    <Panel title="Cached reporting data" subtitle="Applies to global search, Protected Data, Microsoft 365 Protected Objects, Protection Pulse, recovery catalogs, capacity forecasts, Protection Inspection and Job Inspection.">
      <form className={styles.panelBody} onSubmit={save}>
        {stored === null && !error && <p role="status">{t('Loading…')}</p>}
        {stored !== null && <fieldset className={styles.fields + ' max-w-md'} disabled={saving}>
          <label className={styles.field}>
            {t('Refresh interval')}
            <select value={choice} onChange={event => { setChoice(event.target.value); setSaved(false); setError('') }}>
              {presets.map(value => <option value={value} key={value}>
                {formatNumber(value)} {t('minutes')}{value === DEFAULT_CACHE_MINUTES ? ' · ' + t('Default') : ''}
              </option>)}
              <option value="custom">{t('Custom interval')}</option>
            </select>
          </label>
          {choice === 'custom' && <label className={styles.field}>
            {t('Minutes')}
            <Input type="number" required min={MIN_CACHE_MINUTES} max={MAX_CACHE_MINUTES} step={1}
              value={custom} onChange={event => { setCustom(event.target.value); setSaved(false); setError('') }}/>
            <small>{t('Enter a whole number between 1 and 1,440 minutes.')}</small>
          </label>}
          <p className={styles.hint}>{t('After this interval, opening a reporting view can refresh its data. Use Refresh in Protection Pulse to check sooner.')}{' '}
            {t('Saved VBR connections refresh the 7-day and 30-day workload session views in the background at this interval.')}</p>
          <Button type="submit" disabled={!valid || minutes === stored}>
            {saving && <Loader2 size={15} className="animate-spin" aria-hidden/>}
            {t(saving ? 'Saving…' : 'Save changes')}
          </Button>
        </fieldset>}
        {error && <div className={styles.error} role="alert">{t(error)}
          {stored === null && <Button type="button" variant="outline" size="sm" onClick={() => { setError(''); setAttempt(value => value + 1) }}>{t('Retry')}</Button>}
        </div>}
        {saved && <p className={styles.applied} role="status"><Check size={15} aria-hidden/>{t('Cache settings saved.')}</p>}
      </form>
    </Panel>
  </div>
}
