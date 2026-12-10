// Open Backup UI v1.5.0
import { useI18n } from '@/components/providers/i18n-provider'
import { useId, type ReactNode } from 'react'
import type { Option } from '@/lib/inventory-catalog/registration'
import { normalizeProxmoxAddress } from '@/lib/inventory-catalog/proxmox-enrollment'
import builder from '@/components/job-builder/builder.module.css'
import styles from './registration.module.css'

export type ProxmoxConnectionFields = {
  address: string
  port: string
  credentialId: string
  description: string
}
export type ProxmoxCredentialOption = Option & { rootWithSudo?: boolean }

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
