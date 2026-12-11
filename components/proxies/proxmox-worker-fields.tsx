'use client'
// Open Backup UI v1.5.0
import { useI18n } from '@/components/providers/i18n-provider'
import { Field, Toggle } from '@/components/job-builder/policy-editors'
import s from '@/components/job-builder/builder.module.css'

export type WorkerChoice = {id: string; name: string; freeBytes?: number}
export type WorkerOptions = {
  sourceKey: string; sourceName: string; hosts: WorkerChoice[]
  workers: {id: string; name: string; hostName?: string; status?: string; lastTestSessionId?: string}[]
}
export type HostOptions = {
  sourceKey: string; storages: WorkerChoice[]; networks: WorkerChoice[]
  defaults: {name: string; description: string; storageId: string; networkId: string; maxConcurrentTasks: number; cpuCount: number; memoryGb: number; dhcp: boolean; automaticDns: boolean; enableUpdater: boolean}
}
export type WorkerDraft = {
  name: string; description: string; storageId: string; networkId: string
  maxConcurrentTasks: string; cpuCount: string; memoryGb: string; vmId: string
  dhcp: boolean; ipAddress: string; subnetMask: string; gateway: string; vlan: string
  automaticDns: boolean; dns: string; enableUpdater: boolean
}
export function initialDraft(options: HostOptions): WorkerDraft {
  const d = options.defaults
  return {...d, storageId: options.storages.some(row => row.id === d.storageId) ? d.storageId : '',
    networkId: options.networks.some(row => row.id === d.networkId) ? d.networkId : '',
    maxConcurrentTasks: String(d.maxConcurrentTasks), cpuCount: String(d.cpuCount), memoryGb: String(d.memoryGb),
    vmId: '', ipAddress: '', subnetMask: '', gateway: '', vlan: '', dns: ''}
}
export function dnsAddresses(text: string) {
  return text.trim().split(/[\s,]+/).filter(Boolean)
}
function ipv4(text: string) {
  const octets = text.trim().split('.')
  return octets.length === 4 && octets.every(octet => /^(0|[1-9]\d{0,2})$/.test(octet) && Number(octet) <= 255)
}
function mask(text: string) {
  if (!ipv4(text)) return false
  const bits = text.trim().split('.').map(octet => Number(octet).toString(2).padStart(8, '0')).join('')
  return /^1+0*$/.test(bits)
}
export function wholeNumber(text: string, min: number, max: number = Number.MAX_SAFE_INTEGER) {
  return /^\d+$/.test(text) && Number(text) >= min && Number(text) <= max
}
export function validNetwork(draft: WorkerDraft, options: HostOptions) {
  const addresses = dnsAddresses(draft.dns)
  return options.networks.some(row => row.id === draft.networkId) && (!draft.vlan || wholeNumber(draft.vlan,1,4094)) &&
    (draft.dhcp || ipv4(draft.ipAddress) && mask(draft.subnetMask) && (!draft.gateway.trim() || ipv4(draft.gateway))) &&
    (draft.automaticDns ? draft.dhcp : addresses.length <= 2 && addresses.every(ipv4))
}
type FieldsProps = {options: HostOptions; draft: WorkerDraft; change: (update: Partial<WorkerDraft>) => void}

export function PlacementFields({options, draft, change, sizing}: FieldsProps & {sizing: boolean}) {
  const { t } = useI18n()
  return <>
    <div className={s.fields}>
      <Field label={t('Worker name')}><input required maxLength={63} value={draft.name} autoComplete="off" spellCheck={false}
        onChange={event => change({name:event.target.value})} /></Field>
      <Field label={t('Storage')}><select required value={draft.storageId} onChange={event => change({storageId:event.target.value})}>
        <option value="">{t('Select…')}</option>{options.storages.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></Field>
    </div>
    <Field label={t('Concurrent tasks')}><input required type="number" min="2" max="128" step="1" value={draft.maxConcurrentTasks} onChange={event => change({maxConcurrentTasks:event.target.value})}/></Field>
    <details className={s.selectedList}><summary>{t('Advanced settings')}</summary>
      <Field label={t('Description')}><input maxLength={1024} value={draft.description} onChange={event => change({description:event.target.value})}/></Field>
      <div className={s.fields}>
        <Field label={t('vCPUs')}><input required type="number" min="1" max="999" step="1" value={draft.cpuCount} disabled={sizing} onChange={event => change({cpuCount:event.target.value})}/></Field>
        <Field label={t('Memory (GiB)')}><input required type="number" min="1" max="999" step="1" value={draft.memoryGb} disabled={sizing} onChange={event => change({memoryGb:event.target.value})}/></Field>
        <Field label={t('VM ID')}><input type="number" min="100" max="999999999" step="1" value={draft.vmId} placeholder={t('Automatic')} onChange={event => change({vmId:event.target.value})}/></Field>
      </div>
      <Toggle label={t('Allow internet access for worker updates')} checked={draft.enableUpdater} onChange={enableUpdater => change({enableUpdater})}/>
    </details>
  </>
}
export function NetworkFields({options, draft, change}: FieldsProps) {
  const { t } = useI18n()
  return <>
    <div className={s.fields}>
      <Field label={t('Network bridge')}><select required value={draft.networkId} onChange={event => change({networkId:event.target.value})}>
        <option value="">{t('Select…')}</option>{options.networks.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select></Field>
      <Field label={t('IP assignment')}><select value={draft.dhcp ? 'dhcp' : 'static'} onChange={event => {
        const dhcp = event.target.value === 'dhcp'
        change({dhcp, automaticDns: dhcp})
      }}><option value="dhcp">{t('Automatic (DHCP)')}</option><option value="static">{t('Static IPv4')}</option></select></Field>
    </div>
    {!draft.dhcp && <div className={s.fields}>
      <Field label={t('IPv4 address')}><input required inputMode="decimal" value={draft.ipAddress} onChange={event => change({ipAddress:event.target.value})}/></Field>
      <Field label={t('Subnet mask')}><input required inputMode="decimal" value={draft.subnetMask} onChange={event => change({subnetMask:event.target.value})}/></Field>
      <Field label={t('Default gateway')}><input inputMode="decimal" value={draft.gateway} onChange={event => change({gateway:event.target.value})}/></Field>
    </div>}
    <div className={s.fields}>
      <Field label={t('VLAN tag')}><input type="number" min="1" max="4094" step="1" placeholder={t('Optional')} value={draft.vlan} onChange={event => change({vlan:event.target.value})}/></Field>
      <Field label={t('DNS servers')}><select value={draft.automaticDns?'auto':'manual'} onChange={event => change({automaticDns:event.target.value==='auto'})}>
        <option value="auto" disabled={!draft.dhcp}>{t('Automatic (DHCP)')}</option><option value="manual">{t('Manual')}</option>
      </select></Field>
    </div>
    {!draft.automaticDns && <Field label={t('DNS server addresses')} hint={t('Enter up to two IPv4 addresses, separated by a comma.')}>
      <input value={draft.dns} spellCheck={false} onChange={event => change({dns:event.target.value})}/>
    </Field>}
  </>
}
