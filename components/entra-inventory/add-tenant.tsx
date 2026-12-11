'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, CheckCircle2, KeyRound, ListChecks, Loader2, Plus, Settings2, UsersRound } from 'lucide-react'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { useI18n } from '@/components/providers/i18n-provider'
import { DataLoading } from '@/components/ui/data-loading'
import { InventoryWizard, InventoryStepPanel, InventoryWizardActions } from '@/components/inventory-catalog/inventory-wizard'
import s from '@/components/job-builder/builder.module.css'

const inventory = '/vbr/inventory/entra'
const endpoint = '/api/vbr/entra-inventory/add'
const guid = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}'
const sessionIdPattern = new RegExp('^'+guid+'$')
type Setup = { sourceName: string; sourceKey: string; repositoriesComplete: boolean; repositories: { id: string; name: string }[] }

async function encodePfx(file: File, readError: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    reader.onerror = () => reject(new Error(readError))
    reader.readAsDataURL(file)
  })
}

export function AddEntraTenant() {
  const { t } = useI18n()
  const [setup, setSetup] = useState<Setup>()
  const [attempt, setAttempt] = useState(0)
  const [method, setMethod] = useState<'secret' | 'certificate'>('secret')
  const [step, setStep] = useState(0)
  const [tenant, setTenant] = useState('')
  const [app, setApp] = useState('')
  const [description, setDescription] = useState('')
  const [region, setRegion] = useState('Global')
  const [repository, setRepository] = useState('')
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState('')
  const [sessionId, setSessionId] = useState('')
  const lock = useRef(false)
  useEffect(() => {
    const controller = new AbortController()
    applicationRequest<Setup>(endpoint, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setSetup(value)
    }).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [attempt])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!setup || lock.current || sessionId || uncertain) return
    const form = event.currentTarget
    const input = form.elements.namedItem('pfx') as HTMLInputElement | null
    const file = input?.files?.[0]
    if ((step === 1 || step === 3) && method === 'certificate' && (!file || !/\.(pfx|p12)$/i.test(file.name) || !file.size || file.size > 1024 * 1024)) {
      setStep(1)
      setError(t('Certificate must be a PFX or P12 file of 1 MiB or less.'))
      return
    }
    if (step < 3) {
      const section = form.querySelector<HTMLElement>('[data-step="'+step+'"]')
      const fields = section?.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select') ?? []
      for (const field of fields) if (!field.reportValidity()) return
      setError('')
      setStep(step + 1)
      return
    }
    lock.current = true
    setError('')
    setBusy(true)
    let submitted = false
    try {
      const values = new FormData(form)
      const value = (name: string) => String(values.get(name) ?? '')
      const credential = method === 'secret' ? { kind: method, secret: value('secret') }
        : { kind: method, certificate: await encodePfx(file as File, t('Certificate file could not be read.')), password: value('password') || undefined }
      submitted = true
      const result = await applicationRequest<{ sessionId: string }>(endpoint, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          sourceKey: setup.sourceKey, azureTenantId: value('tenant').trim(), applicationId: value('app').trim(),
          description: value('description').trim() || undefined, region: value('region') || 'Global',
          cacheRepositoryId: value('repository') || undefined, credential,
        }) })
      if (typeof result?.sessionId !== 'string' || !sessionIdPattern.test(result.sessionId)) {
        setUncertain(true)
        setError(t('Check inventory and VBR sessions before submitting again.'))
      } else setSessionId(result.sessionId)
    } catch (e) {
      const unknown = submitted && (!(e instanceof ApplicationRequestError) || e.kind === 'network' || e.status >= 500 || e.status < 300)
      setUncertain(unknown)
      setError(unknown ? t('Check inventory and VBR sessions before submitting again.') : e instanceof Error ? e.message : t('Request failed'))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  const stepLabels = [t('Tenant settings'), t('Authentication'), t('More settings'), t('Review registration')]
  const methodLabel = method === 'certificate' ? t('Application certificate') : t('Application secret')
  const regionLabel = region === 'China' ? t('China') : region === 'Government' ? t('Government') : t('Global')
  const repositoryLabel = setup?.repositories.find(item => item.id === repository)?.name ?? t('Use the default cache repository')
  const locked = busy || uncertain || Boolean(sessionId)
  function changeStep(index: number) {
    if (locked || index >= step) return
    setError('')
    setStep(index)
  }
  return <InventoryWizard title={t('Add tenant')} description={t('Use an existing Microsoft Entra app registration.')}
    sourceName={setup?.sourceName} cancelHref={inventory} cancelDisabled={busy} steps={stepLabels.map(label => ({ label }))}
    step={step} onStepChange={changeStep} locked={locked} summaryTitle={t('Microsoft Entra ID')}
    summaryRows={[
      { label: t('Tenant ID'), value: tenant || '—' },
      { label: t('Authentication'), value: methodLabel },
      { label: t('Region'), value: regionLabel },
    ]}>
    {error && <div role="alert" className={s.notice}>{error} {!setup && <button type="button" className={s.link}
      onClick={() => { setError(''); setAttempt(n => n + 1) }}>{t('Retry')}</button>}</div>}
    {!setup && !error && <DataLoading status={t('Loading tenant settings…')}/>}
    {sessionId ? <InventoryStepPanel title={t('Registration submitted')} icon={<CheckCircle2 size={18}/>}>
      <p role="status">{t('VBR accepted the request to add this tenant.')}</p>
      <InventoryWizardActions><Link className={s.button} href={inventory}>{t('Back to inventory')}</Link>
        <Link className={s.primary} href={'/vbr/sessions/' + sessionId}>{t('View session')}<ArrowRight size={14}/></Link>
      </InventoryWizardActions>
    </InventoryStepPanel> : setup && <form onSubmit={submit} autoComplete="off" noValidate>
      <InventoryStepPanel title={stepLabels[step]} icon={[<UsersRound key="tenant" size={18}/>, <KeyRound key="auth" size={18}/>,
        <Settings2 key="settings" size={18}/>, <ListChecks key="review" size={18}/>][step]}>
        <fieldset disabled={busy || uncertain}>
          {/* Keep credential and file inputs mounted between steps. Only non-secret fields appear in the review. */}
          <section data-step={0} hidden={step !== 0}><div className={s.fields}>
            <label className={s.field}>{t('Tenant ID')}<input name="tenant" value={tenant} onChange={e => setTenant(e.target.value)} required pattern={guid} spellCheck={false}/></label>
            <label className={s.field}>{t('Application ID')}<input name="app" value={app} onChange={e => setApp(e.target.value)} required pattern={guid} spellCheck={false}/></label>
            <label className={s.field}>{t('Description')}<input name="description" value={description} onChange={e => setDescription(e.target.value)} maxLength={1024}/></label>
          </div></section>
          <section data-step={1} hidden={step !== 1}><div className={s.fields}>
            <label className={s.field}>{t('Authentication')}<select aria-label={t('Authentication')} value={method} onChange={e => setMethod(e.target.value as typeof method)}>
              <option value="secret">{t('Application secret')}</option><option value="certificate">{t('Application certificate')}</option>
            </select></label>
            {method === 'secret' ? <label className={s.field}>{t('Application secret')}<input type="password" name="secret" autoComplete="off" required maxLength={8192}/></label>
              : <><label className={s.field}>{t('Certificate file (.pfx or .p12)')}<input type="file" name="pfx" accept=".pfx,.p12" required className="file:mr-2"/></label>
                <label className={s.field}>{t('Certificate passphrase')}<input type="password" name="password" autoComplete="off" maxLength={8192}/></label></>}
          </div></section>
          <section data-step={2} hidden={step !== 2}><div className={s.fields}>
            <label className={s.field}>{t('Region')}<select name="region" value={region} onChange={e => setRegion(e.target.value)}>
              <option value="Global">{t('Global')}</option><option value="China">{t('China')}</option><option value="Government">{t('Government')}</option>
            </select></label>
            <label className={s.field}>{t('Cache repository')}<select name="repository" value={repository} onChange={e => setRepository(e.target.value)}>
              <option value="">{t('Use the default cache repository')}</option>
              {setup.repositories.map(repo => <option key={repo.id} value={repo.id}>{repo.name}</option>)}
            </select></label>
          </div>{!setup.repositoriesComplete && <p className={s.muted}>{t('Cache repository choices are unavailable.')}</p>}</section>
          {step === 3 && <dl className={s.reviewGrid}>
            {[[t('Tenant ID'), tenant], [t('Application ID'), app], [t('Authentication'), methodLabel],
              [t('Region'), regionLabel], [t('Cache repository'), repositoryLabel], ...(description ? [[t('Description'), description]] : [])]
              .map(([label, value]) => <div className={s.reviewItem} key={label}>
                <dt className="mb-2 text-xs text-muted-foreground">{label}</dt><dd className="break-words text-sm">{value}</dd></div>)}
          </dl>}
        </fieldset>
        <InventoryWizardActions onBack={step ? () => changeStep(step - 1) : undefined} disabled={locked}>
          {uncertain ? <Link className={s.button} href="/vbr/sessions">{t('Sessions')}<ArrowRight size={14}/></Link>
            : <button type="submit" className={s.primary} disabled={busy}>{busy ? <Loader2 className="animate-spin" size={15}/> :
              step === 3 ? <Plus size={15}/> : null}{step === 3 ? t('Add tenant') : t('Next')}{step < 3 && <ArrowRight size={14}/>}</button>}
        </InventoryWizardActions>
      </InventoryStepPanel>
    </form>}
  </InventoryWizard>
}
