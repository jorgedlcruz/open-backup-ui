// Open Backup UI v1.5.0
import { useI18n } from '@/components/providers/i18n-provider'
import { useId, type ReactNode } from 'react'
import type { Option } from '@/lib/inventory-catalog/registration'
import builder from '@/components/job-builder/builder.module.css'
import styles from './registration.module.css'

export type ProxmoxConnectionFields = {
  address: string
  port: string
  credentialId: string
  description: string
}
export type ProxmoxCredentialOption = Option & { rootWithSudo?: boolean }

// Preserve an explicitly pasted :443. URL.port erases the HTTPS default.
export function normalizeProxmoxAddress(value: string): { host: string; port?: number } | null {
  const raw = value.trim().replace(/^https:\/\//i, '').replace(/\/$/, '')
  if (!raw || /[\s/@\\?#%]/.test(raw)) return null
  const match = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(raw)
  if (!match) return null
  const host = match[1]
  const port = match[2] ? Number(match[2]) : undefined
  if (port !== undefined && (port < 1 || port > 65535)) return null
  try {
    const parsed = new URL('https://' + host)
    if (host.toLowerCase() !== parsed.hostname || host.length > 253 ||
      !host.replace(/\.$/, '').split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) return null
    return { host: parsed.hostname, port }
  } catch { return null }
}

export function ProxmoxSourceFields({ values, accounts, credentialAction, disabled, onChange }: {
  values: ProxmoxConnectionFields
  accounts: ProxmoxCredentialOption[]
  credentialAction?: ReactNode
  disabled: boolean
  onChange: (values: ProxmoxConnectionFields) => void
}) {
  const { t } = useI18n()
  const credentialHintId = useId()
  const rootWithSudo = accounts.find(account => account.id === values.credentialId)?.rootWithSudo
  function normalize() {
    const normalized = normalizeProxmoxAddress(values.address)
    if (normalized) onChange({ ...values, address: normalized.host, port: normalized.port?.toString() || values.port })
  }
  return <fieldset disabled={disabled} className={builder.fields + ' ' + styles.fields}>
    <label className={builder.field}>
      <span>{t('DNS name or IPv4 address')}</span>
      <input name="address" value={values.address} required maxLength={2048} autoComplete="off" spellCheck={false}
        onChange={event => onChange({ ...values, address: event.target.value })} onBlur={normalize}/>
      <small>{t('Enter one Proxmox VE node to discover its cluster.')}</small>
    </label>
    <label className={builder.field}>
      <span>{t('HTTPS management port')}</span>
      <input name="port" type="number" inputMode="numeric" min={1} max={65535} step={1} required value={values.port}
        onChange={event => onChange({ ...values, port: event.target.value })}/>
    </label>
    <div className={builder.wide}>
      <label className={builder.field}>
      <span>{t('SSH credentials')}</span>
      <select name="credentialId" aria-describedby={credentialHintId} value={values.credentialId} required onChange={event => onChange({ ...values, credentialId: event.target.value })}>
        <option value="">{accounts.length ? t('Select…') : t('No saved credentials')}</option>
        {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
      </select>
      </label>
      <small id={credentialHintId} className={styles.credentialHint} role={rootWithSudo ? 'status' : undefined}>
        {rootWithSudo ? t('This saved root account uses sudo. The entry node must have sudo installed. You can also add credentials for a direct root connection.')
          : t('Choose a saved SSH account with root or elevated privileges on the entry node.')}
      </small>
      {credentialAction}
    </div>
    <label className={builder.field + ' ' + builder.wide}>
      <span>{t('Description')} <small>({t('Optional')})</small></span>
      <input name="description" value={values.description} maxLength={2048}
        onChange={event => onChange({ ...values, description: event.target.value })}/>
    </label>
  </fieldset>
}
