'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Archive, ArrowRight, Check, CircleCheck, Layers3, ShieldCheck } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { InventoryWizard, InventoryStepPanel, InventoryWizardActions } from '@/components/inventory-catalog/inventory-wizard'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { defaults, scheduleSchema, universalDefaults, universalRetentionSchema, type Schedule, type UniversalRetention } from '@/lib/job-builder/model'
import { observeJobSourceChanges } from '@/lib/job-builder/source-change'
import { UniversalPolicyPicker, UniversalRetentionEditor } from './universal-policy'
import { Field, ScheduleEditor, Toggle } from './policy-editors'
import { credentialTypeLabel } from './diagnostics'
import { usePolicyPresentation } from './presentation'
import { ProxmoxWorkloads, proxmoxJobsEndpoint, type NamedChoice, type ProxmoxSelection } from './proxmox-workloads'
import s from './builder.module.css'

type Guest = { applicationAware: boolean; indexing: boolean; credentialId: string }
type Maintenance = { enabled: boolean; days: number }
type Setup = {
  sourceKey: string; sourceName: string; clusters: NamedChoice[]; repositories: NamedChoice[]
  credentials: (NamedChoice & { type: 'Standard' | 'Linux' | 'ManagedService' })[]
  defaults: { repositoryId?: string; retention: UniversalRetention; schedule: Schedule; guest: Guest; maintenance: Maintenance }
}
type OptionsState = { version: number; setup?: Setup; error?: string }

export function ProxmoxJobWizard() {
  const { t } = useI18n()
  const [version, setVersion] = useState(0)
  const [result, setResult] = useState<OptionsState>()
  useEffect(() => observeJobSourceChanges(() => setVersion(value => value + 1)), [])
  useEffect(() => {
    const controller = new AbortController()
    applicationRequest<Setup>(proxmoxJobsEndpoint, { signal: controller.signal }).then(setup => {
      if (!controller.signal.aborted) setResult({ version, setup })
    }).catch(cause => {
      if (!controller.signal.aborted) setResult({ version, error: cause.message })
    })
    return () => controller.abort()
  }, [version])

  const active = result?.version === version ? result : undefined
  if (active?.setup) return <JobForm key={active.setup.sourceKey} setup={active.setup} />
  return <main className={s.page}>
    <Link href="/vbr/jobs" className={s.link}>{t('Jobs & policies')}</Link>
    <header className={s.header}><h1>{t('Proxmox VE backup job')}</h1></header>
    {active?.error ? <div role="alert" className={s.error}>{t(active.error)}{' '}
      <button type="button" className={s.button} onClick={() => setVersion(value => value + 1)}>{t('Retry')}</button></div>
      : <p className={s.loading} role="status">{t('Loading job settings…')}</p>}
  </main>
}

function JobForm({ setup }: { setup: Setup }) {
  const { t, formatNumber } = useI18n()
  const { summary } = usePolicyPresentation()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selection, setSelection] = useState<ProxmoxSelection[]>([])
  const [repositoryId, setRepository] = useState(setup.defaults.repositoryId ?? '')
  const [retention, setRetention] = useState<UniversalRetention>(setup.defaults.retention ?? universalDefaults)
  const [schedule, setSchedule] = useState<Schedule>({ ...(setup.defaults.schedule ?? defaults.schedule), mode: 'manual' })
  const [guest, setGuest] = useState<Guest>(setup.defaults.guest)
  const [maintenance, setMaintenance] = useState<Maintenance>(setup.defaults.maintenance)
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const lock = useRef(false)
  const pendingKey = 'vbr-proxmox-job:pending:' + setup.sourceKey + ':' + name.trim().toLowerCase()
  const repository = setup.repositories.find(item => item.id === repositoryId)
  const steps = [t('Workload'), t('Protection settings'), t('Review')].map(label => ({ label }))
  const guestEnabled = guest.applicationAware || guest.indexing
  const account = setup.credentials.find(item => item.id === guest.credentialId)
  const hasContainer = selection.some(item => item.type === 'Cluster')
  const scopeLabel = t(hasContainer ? '{count} selected objects' : '{count} virtual machines', { count: formatNumber(selection.length) })
  const canReview = !!name.trim() && !!selection.length && !!repository && (!guestEnabled || !!account) &&
    (!maintenance.enabled || Number.isInteger(maintenance.days) && maintenance.days > 0 && maintenance.days <= 9999) &&
    universalRetentionSchema.safeParse(retention).success && scheduleSchema.safeParse(schedule).success
  const plan = [
    { label: t('Protected scope'), value: scopeLabel },
    { label: t('Backup repository'), value: repository?.name || t('Choose a destination') },
    { label: t('Recovery history'), value: summary('universalRetention', retention) },
    { label: t('Schedule'), value: summary('schedule', schedule) },
  ]

  function move(index: number) {
    if (lock.current || uncertain || saved) return
    setStep(index)
    setError('')
  }

  async function submit() {
    if (lock.current || !canReview || uncertain || saved) return
    const create = step === 2
    const body = { action: create ? 'create' : 'validate', sourceKey: setup.sourceKey, name: name.trim(), description: description.trim(),
      includes: selection.map(({ clusterId, id, type }) => ({ clusterId, id, type })), repositoryId, retention, schedule,
      maintenance: maintenance.enabled ? maintenance : { enabled: false, days: setup.defaults.maintenance.days },
      guest: { ...guest, credentialId: guestEnabled ? guest.credentialId : '' } }
    if (create) {
      try {
        if (sessionStorage.getItem(pendingKey)) { setUncertain(true); return }
        sessionStorage.setItem(pendingKey, 'pending')
      } catch { /* In-memory submission protection also applies when storage is unavailable. */ }
    }
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const response = await applicationRequest<{ id?: string; valid?: boolean }>(proxmoxJobsEndpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (create) {
        if (!response?.id) throw new Error()
        try { sessionStorage.removeItem(pendingKey) } catch { /* Optional tab storage. */ }
        setSaved(response.id)
      } else {
        if (response?.valid !== true) throw new Error(t('The request could not be completed.'))
        setStep(2)
      }
    } catch (cause) {
      const unknown = create && (!(cause instanceof ApplicationRequestError) || cause.kind === 'network' ||
        (cause.uncertain ?? (cause.status >= 500 || cause.status < 300)))
      if (unknown) setUncertain(true)
      else if (create) {
        try { sessionStorage.removeItem(pendingKey) } catch { /* Optional tab storage. */ }
        setStep(1)
      }
      if (!unknown) setError(cause instanceof Error ? t(cause.message) : t('The request could not be completed.'))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }

  return <InventoryWizard parent="jobs" cancelHref="/vbr/jobs" cancelDisabled={busy}
    title={t('Proxmox VE backup job')} sourceName={setup.sourceName} steps={steps} step={step}
    summaryTitle={name.trim() || t('Your next backup job')} summaryRows={plan} locked={busy || uncertain || !!saved} onStepChange={move}>
    {saved ? <InventoryStepPanel title={t('Job created successfully')} icon={<CircleCheck size={19} />}>
      <p>{name.trim()}</p><div className={s.saveBar}>
        <Link className={s.primary} href="/vbr/jobs">{t('Jobs & policies')}<ArrowRight size={15} /></Link>
      </div>
    </InventoryStepPanel> : <>
      <fieldset disabled={busy || uncertain}>
        {step === 0 && <InventoryStepPanel title={t('Workload')} icon={<Layers3 size={19} />}>
          <Field label={t('Job name')}><input value={name} required maxLength={40} onChange={event => setName(event.target.value)} /></Field>
          <Field label={t('Description')}><input value={description} maxLength={1024} onChange={event => setDescription(event.target.value)} /></Field>
          <ProxmoxWorkloads sourceKey={setup.sourceKey} clusters={setup.clusters} selected={selection} onChange={setSelection} />
        </InventoryStepPanel>}
        {step === 1 && <InventoryStepPanel title={t('Protection settings')} icon={<Archive size={19} />}>
          <Field label={t('Backup repository')}>
            <select value={repository?.id ?? ''} onChange={event => setRepository(event.target.value)} required>
              <option value="">{t('Choose a destination')}</option>
              {setup.repositories.map(repo => <option value={repo.id} key={repo.id}>{repo.name}</option>)}
            </select>
          </Field>
          <UniversalPolicyPicker sourceKey={setup.sourceKey} value={retention} onChange={setRetention} />
          <UniversalRetentionEditor value={retention} onChange={setRetention} />
          <details className={s.selectedList} open={guestEnabled || undefined}>
            <summary>{t('Guest processing')}</summary>
            <Toggle label={t('Application-aware processing')} checked={guest.applicationAware}
              detail={t('VBR requires application processing to succeed and truncates SQL Server transaction logs.')}
              onChange={applicationAware => setGuest({ ...guest, applicationAware })} />
            <Toggle label={t('Guest file indexing')} checked={guest.indexing} onChange={indexing => setGuest({ ...guest, indexing })} />
            {guestEnabled && <Field label={t('Guest OS credentials')}>
              <select value={guest.credentialId} required onChange={event => setGuest({ ...guest, credentialId: event.target.value })}>
                <option value="">{t('Select…')}</option>
                {(['Standard', 'Linux', 'ManagedService'] as const).map(type => {
                  const accounts = setup.credentials.filter(item => item.type === type)
                  return accounts.length ? <optgroup key={type} label={credentialTypeLabel(t, type)}>
                    {accounts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </optgroup> : null
                })}
              </select>
            </Field>}
          </details>
          <details className={s.selectedList} open={maintenance.enabled || undefined}>
            <summary>{t('Maintenance')}</summary>
            <Toggle label={t('Delete backup data for removed VMs')} checked={maintenance.enabled}
              onChange={enabled => setMaintenance({ ...maintenance, enabled })} />
            {maintenance.enabled && <Field label={t('Days after removal')}>
              <input type="number" min="1" max="9999" required value={maintenance.days || ''}
                onChange={event => setMaintenance({ ...maintenance, days: Number(event.target.value) })} />
            </Field>}
          </details>
          <section className={s.section}><h3>{t('Schedule')}</h3><ScheduleEditor value={schedule} onChange={setSchedule} /></section>
        </InventoryStepPanel>}
        {step === 2 && <InventoryStepPanel title={t('Review plan')} icon={<ShieldCheck size={19} />}>
          <div className={s.reviewGrid}>
            <div className={s.reviewItem}><h3>{t('Job name')}</h3><p>{name.trim()}</p>{description && <p>{description}</p>}</div>
            <div className={s.reviewItem}><h3>{t('Protected scope')}</h3><p>{scopeLabel}</p>
              {hasContainer && <p>{t('Includes VMs added to this host or cluster later.')}</p>}
              <details><summary className={s.link}>{t('Details')}</summary>{selection.map(item =>
                <p key={item.clusterId + ':' + item.id}>{item.name} · {item.type === 'Cluster' ? t('All VMs on this Proxmox source') : setup.clusters.find(cluster => cluster.id === item.clusterId)?.name}</p>)}</details>
            </div>
            <div className={s.reviewItem}><h3>{t('Backup repository')}</h3><p>{repository?.name}</p></div>
            <div className={s.reviewItem}><h3>{t('Retention')}</h3><p>{summary('universalRetention', retention)}</p>
              {!!(retention.gfsWeeks || retention.gfsMonths || retention.gfsYears) && <p>{[
                retention.gfsWeeks && t('{count} weeks', { count: formatNumber(retention.gfsWeeks) }),
                retention.gfsMonths && t('{count} months', { count: formatNumber(retention.gfsMonths) }),
                retention.gfsYears && t('{count} years', { count: formatNumber(retention.gfsYears) }),
              ].filter(Boolean).join(' · ')}</p>}
            </div>
            <div className={s.reviewItem}><h3>{t('Schedule')}</h3><p>{summary('schedule', schedule)}</p></div>
            <div className={s.reviewItem}><h3>{t('Guest processing')}</h3>
              <p>{guest.applicationAware ? t('Application-aware processing') : t('Crash-consistent')}{guest.indexing && <> · {t('Guest file indexing')}</>}</p>
              {guest.applicationAware && <p>{t('VBR requires application processing to succeed and truncates SQL Server transaction logs.')}</p>}
              {guestEnabled && account && <p>{account.name}</p>}
            </div>
            {maintenance.enabled && <div className={s.reviewItem}><h3>{t('Delete backup data for removed VMs')}</h3>
              <p>{t('{count} days', { count: formatNumber(maintenance.days) })}</p></div>}
          </div>
          <p className={s.notice}>{t(schedule.mode === 'manual' ? 'The job will be created for manual runs.' : 'The job will be created with its automatic schedule enabled.')}</p>
        </InventoryStepPanel>}
      </fieldset>
      {error && <p role="alert" className={s.error}>{error}</p>}
      {uncertain && <div role="alert" className={s.error}>
        <p>{t('A previous creation request has an unconfirmed outcome.')}</p>
        <div className={s.actions}>
          <Link className={s.link} href="/vbr/jobs" target="_blank" rel="noopener noreferrer">{t('Check Jobs & Policies')}</Link>
          <button type="button" className={s.button} onClick={() => {
            try { sessionStorage.removeItem(pendingKey) } catch { /* Optional tab storage. */ }
            setUncertain(false)
            setStep(0)
          }}>{t('I checked VBR. Reopen draft')}</button>
        </div>
      </div>}
      <InventoryWizardActions onBack={step ? () => move(step - 1) : undefined} disabled={busy || uncertain}>
        <button type="button" className={s.primary} disabled={busy || uncertain || (step === 0 ? !name.trim() || !selection.length : !canReview)}
          onClick={step === 0 ? () => move(1) : submit}>
          {busy ? t('Working…') : step === 0 ? t('Continue') : step === 1 ? t('Review plan') : t('Create Backup Job')}
          {step === 2 ? <Check size={15} /> : <ArrowRight size={15} />}
        </button>
      </InventoryWizardActions>
    </>}
  </InventoryWizard>
}
