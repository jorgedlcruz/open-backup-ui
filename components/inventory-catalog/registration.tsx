'use client'
// Open Backup UI v1.5.0
import { useCallback, useId, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ArrowRight, Check, CircleCheck, Database, KeyRound, ListChecks, Pencil, Plus, Server, Shapes, TriangleAlert, UsersRound } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Loading, Notice, useEvidence } from '@/components/investigation/shared'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { vbrError } from '@/lib/i18n/vbr-errors'
import { catalogNames, destinations } from '@/lib/inventory-catalog/model'
import { registrationKinds, registrationLabels, validateRegistration, type Family, type Kind, type Option, type RegistrationOptions, type VmwareRegistrationCertificate } from '@/lib/inventory-catalog/registration'
import { InventoryWizard, InventoryStepPanel, InventoryWizardActions } from './inventory-wizard'
import { groupedFields, RegistrationInput, ReviewFields, SourceTypeChoices, VmwareCertificateReview } from './registration-fields'
import { VmwareCredentialForm } from './vmware-credential-form'
import builder from '@/components/job-builder/builder.module.css'
import styles from './registration.module.css'

const groupIcons = { Source:Server, 'Protected objects':UsersRound, Credentials:KeyRound, Storage:Database }

export function InventoryRegistration({ family }: { family:Family }) {
  const { t, formatNumber } = useI18n()
  const [kind,setKind] = useState<Kind>(registrationKinds[family][0])
  const [values,setValues] = useState<Record<string,string>>({})
  const firstStep=registrationKinds[family].length===1 ? 1 : 0
  const [step,setStep] = useState(firstStep)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [uncertain,setUncertain] = useState(false)
  const [session,setSession] = useState('')
  const [certificate,setCertificate] = useState<VmwareRegistrationCertificate | null>(null)
  const [accepted,setAccepted] = useState(false)
  const [editingAccount,setEditingAccount]=useState(false)
  const [savedAccounts,setSavedAccounts]=useState<{sourceKey:string;credentials:Option[]}|null>(null)
  const accountPicker=useRef<HTMLSelectElement>(null)
  const addAccountButton=useRef<HTMLButtonElement>(null)
  const wizardFormId=useId()
  const sending = useRef(false)
  const load = useCallback((signal:AbortSignal)=>applicationRequest<RegistrationOptions>(
    '/api/vbr/inventory-catalog/register?family='+family,{signal}),[family])
  const {data:initialOptions,error:loadError,loading}=useEvidence(load,0)
  const data=initialOptions && savedAccounts?.sourceKey===initialOptions.sourceKey
    ? {...initialOptions,credentials:savedAccounts.credentials} : initialOptions
  const locked=busy || uncertain || !!session
  const vmwareHost=kind==='ViHost'
  const groups=groupedFields(kind)
  const familyName=family==='openstack'?'Red Hat OpenStack':family==='virtuozzo'?'Virtuozzo Infrastructure':catalogNames[family]
  const destination=family==='openstack'||family==='virtuozzo'?'/vbr/infrastructure/managed-servers?platform='+family:destinations[family]
  const steps=[
    {label:t('Source type')},
    {label:t('Connection settings')},
    {label:t('Review registration')},
  ]
  const summaryRows=[{label:t('Platform'),value:t(familyName)}]
  let enteredName=values.name?.trim() || data?.hosts.find(host=>host.id===values.hostId)?.name
  if (enteredName && (enteredName.includes('://') || enteredName.includes('@') && family!=='groups')) {
    try { enteredName=new URL(enteredName.includes('://')?enteredName:'https://'+enteredName).host } catch { enteredName=undefined }
  }
  if (enteredName) summaryRows.push({label:t('Source type'),value:t(registrationLabels[kind])})
  const membership=values.computers || values.machines
  if (membership?.trim()) summaryRows.push({label:t('Selected items'),value:formatNumber(new Set(membership.split(/\r?\n/).map(v=>v.trim()).filter(Boolean)).size)})
  if (values.regionType) summaryRows.push({label:t('Region'),value:t(values.regionType)})
  if (Object.keys(values).some(key=>/credentialsId$/i.test(key) && !!values[key])) summaryRows.push({label:t('Credentials'),value:t('Configured')})
  const repository=data?.repositories.find(r=>r.id===values.cacheRepositoryId)
  if (repository) summaryRows.push({label:t('Cache repository'),value:repository.name})

  function goTo(index:number) {
    if (locked) return
    setEditingAccount(false)
    if (index<2) {
      setCertificate(null)
      setAccepted(false)
    }
    setError('')
    setStep(index)
  }

  function choose(type:Kind) {
    if (kind===type) return
    setKind(type)
    setValues({})
    setError('')
  }

  async function advance(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!data || sending.current || locked || editingAccount) return
    if (step===0) { goTo(1); return }
    if (!validateRegistration(family,kind,values)) {
      setStep(1)
      setError(t('Check the required fields and identifier formats.'))
      return
    }
    if (step===1 && !vmwareHost) { goTo(2); return }
    if (step===2 && vmwareHost && (!certificate || (!certificate.isTrusted && !accepted))) return

    sending.current=true
    setBusy(true)
    setError('')
    try {
      if (step===1) {
        const result=await applicationRequest<{certificate:VmwareRegistrationCertificate}>('/api/vbr/inventory-catalog/register/certificate',{
          method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({sourceKey:data.sourceKey,name:values.name.trim(),port:values.port,credentialsId:values.credentialsId}),
        })
        if (!result?.certificate?.thumbprint) throw new Error(t('Certificate details are unavailable.'))
        setCertificate(result.certificate)
        setAccepted(false)
        setStep(2)
        return
      }
      const result=await applicationRequest<{sessionId:string}>('/api/vbr/inventory-catalog/register',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({sourceKey:data.sourceKey,family,kind,values:certificate ? {...values,certificateThumbprint:certificate.thumbprint} : values}),
      })
      if (!result.sessionId) throw new Error()
      setSession(result.sessionId)
    } catch (e) {
      if (step===1) {
        setError(e instanceof Error ? vbrError(t,e.message) : t('Certificate details are unavailable.'))
        return
      }
      const unknown=!(e instanceof ApplicationRequestError) || e.kind==='network' || e.status>=500 || e.status<300 || ('uncertain' in e && e.uncertain===true)
      setUncertain(unknown)
      setError(!unknown && e instanceof Error ? vbrError(t,e.message) : t('Check VBR sessions before submitting again. The registration outcome is unknown.'))
    } finally {
      sending.current=false
      setBusy(false)
    }
  }

  return <InventoryWizard title={t('Configure')+' '+t(familyName)} steps={steps.slice(firstStep)} step={step-firstStep}
    sourceName={data?.sourceName} onStepChange={index=>goTo(index+firstStep)} locked={locked || !data} cancelDisabled={busy}
    summaryTitle={enteredName || t(registrationLabels[kind])} summaryRows={summaryRows}>
    {loading && <Loading>{t('Loading registration options…')}</Loading>}
    {loadError && <Notice error>{loadError}</Notice>}
    {data && (session ? <InventoryStepPanel title={t('Registration submitted')} icon={<CircleCheck size={19}/>}
      description={t('VBR accepted the request. Track its progress in the session.')}>
      <div className={builder.actions}>
        <Button asChild><Link href={'/vbr/sessions/'+encodeURIComponent(session)}>{t('View session')}<ArrowRight size={15}/></Link></Button>
        <Button asChild variant="outline"><Link href={destination}>{t('View inventory')}</Link></Button>
      </div>
    </InventoryStepPanel> : <div className={styles.blocks}>
      <form id={wizardFormId} onSubmit={advance} hidden/>
      {step===0 && <InventoryStepPanel title={t('Choose an inventory source')} description={t('Select the type of source to register with this backup server.')} icon={<Shapes size={18}/>}>
        <SourceTypeChoices kinds={data.kinds} kind={kind} onChange={choose}/>
      </InventoryStepPanel>}
      {step===1 && groups.map(({label,fields})=>{
        const Icon=groupIcons[label]
        return <InventoryStepPanel key={label} title={t(label)} icon={<Icon size={18}/>}>
          <fieldset className={builder.fields+' '+styles.fields} disabled={locked || (editingAccount && label==='Credentials')}>
            {fields.map(field=><RegistrationInput key={field.key} field={field} kind={kind} data={data} formId={wizardFormId}
              selectRef={vmwareHost && field.key==='credentialsId'?accountPicker:undefined} value={values[field.key]||''}
              onChange={value=>{setValues(previous=>({...previous,[field.key]:value})); setError('')}}/>)}
            {vmwareHost && label==='Credentials' && <Button ref={addAccountButton} type="button" size="sm" variant="outline"
              className={styles.addCredential} aria-expanded={editingAccount} onClick={()=>{setEditingAccount(true);setError('')}}>
              <Plus aria-hidden size={15}/>{t('Add credentials')}
            </Button>}
          </fieldset>
          {vmwareHost && label==='Credentials' && editingAccount && <VmwareCredentialForm sourceKey={data.sourceKey}
            busy={busy} onBusyChange={setBusy}
            onSaved={account=>{
              setSavedAccounts({sourceKey:data.sourceKey,credentials:[account,...data.credentials.filter(row=>row.id!==account.id)]})
              setValues(previous=>({...previous,credentialsId:account.id}))
              setEditingAccount(false)
              requestAnimationFrame(()=>accountPicker.current?.focus())
            }}
            onRefresh={credentials=>{
              setSavedAccounts({sourceKey:data.sourceKey,credentials})
              if (!credentials.some(account=>account.id===values.credentialsId)) setValues(previous=>({...previous,credentialsId:''}))
              setEditingAccount(false)
              requestAnimationFrame(()=>accountPicker.current?.focus())
            }}
            onCancel={()=>{setEditingAccount(false);requestAnimationFrame(()=>addAccountButton.current?.focus())}}/>}
        </InventoryStepPanel>
      })}
      {step===2 && <InventoryStepPanel title={steps[2].label} icon={<ListChecks size={18}/>}
        description={t('Registering this source starts a VBR infrastructure session.')}>
        <div className={styles.reviewSections}>
          <dl className={styles.review}><div><dt>{t('Source type')}</dt><dd>{t(registrationLabels[kind])}</dd></div></dl>
          {groups.map(({label,fields})=>fields.some(field=>!!values[field.key]?.trim()) && <div key={label} className={styles.reviewGroup}>
            <h3>{t(label)}</h3><ReviewFields fields={fields} values={values} kind={kind} data={data}/>
          </div>)}
          {vmwareHost && certificate && <VmwareCertificateReview certificate={certificate} host={values.name.trim()} accepted={accepted}
            onAccept={setAccepted} disabled={locked}/>}
        </div>
        <div className={styles.edit}><Button type="button" variant="outline" size="sm" disabled={locked} onClick={()=>goTo(1)}>
          <Pencil size={14}/>{t('Edit')}
        </Button></div>
      </InventoryStepPanel>}
      {error && <div className={styles.formError} role="alert"><TriangleAlert size={17} aria-hidden/><div>{error}
        {uncertain && <Link className={builder.link} href="/vbr/sessions">{t('View sessions')}<ArrowRight size={14}/></Link>}</div></div>}
      <InventoryWizardActions onBack={step>firstStep?()=>goTo(step-1):undefined} backLabel={t('Back')} disabled={locked}>
        <Button type="submit" form={wizardFormId} disabled={locked || editingAccount || (step===2 && vmwareHost && !(certificate?.isTrusted || accepted))}>
          {step===2 ? <><Check size={15}/>{busy?t('Submitting…'):t('Register source')}</> : <>{step===1 && vmwareHost ? (busy?t('Checking…'):t('Check certificate')) : t('Next')}<ArrowRight size={15}/></>}
        </Button>
      </InventoryWizardActions>
    </div>)}
  </InventoryWizard>
}
