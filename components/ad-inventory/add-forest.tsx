'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CheckCircle2, ClipboardList, KeyRound, Loader2, Network, ShieldCheck } from 'lucide-react'
import { InventoryWizard, InventoryStepPanel, InventoryWizardActions } from '@/components/inventory-catalog/inventory-wizard'
import { Field, Toggle } from '@/components/job-builder/policy-editors'
import { useI18n } from '@/components/providers/i18n-provider'
import styles from '@/components/job-builder/builder.module.css'
import ops from '@/components/operations/operations.module.css'
import { settings as settingsSchema, type Discovery, type ForestJob, type Settings } from '@/lib/ad-inventory/model'
import { ForestMonitoring, retentionLabels, tiers, type ForestSetup } from './forest-monitoring'
import { MachineMapping } from './machine-mapping'

type Certificate = {thumbprint:string; subject:string; issuedBy:string; validBy:string; isTrusted:boolean}
const home = '/vbr/inventory/active-directory'
const endpoint = '/api/vbr/ad-inventory'
const initial:Settings = {
  description:'', mode:'Passive', frequency:24, unit:'Hours', requireAll:false, retention:{daily:0,weekly:0,monthly:0,yearly:0},
  catchAll:[], installAgents:false, daily:false, localTime:'02:00', rescan:false,
}
const stages = [
  ['Connection','Domain controller FQDN'],['Certificate','LDAPS certificate'],['Domain controllers','Machine mapping'],
  ['SLA monitoring','Backup frequency'],['Summary','Review registration'],
]
function Facts({rows}:{rows:{label:string; value:string}[]}) {
  return <dl className={styles.reviewGrid}>{rows.map(({label,value})=><div key={label} className={styles.reviewItem}>
    <dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words text-sm">{value}</dd>
  </div>)}</dl>
}
function mappingName(mapping:Discovery['domainControllers'][number]['mapping']) {
  return typeof mapping?.machine.name==='string' ? mapping.machine.name : ''
}
export function AddForest() {
  const {t,formatDate,formatNumber} = useI18n()
  const [setup,setSetup] = useState<ForestSetup|null>(null)
  const [settings,setSettings] = useState(initial)
  const [step,setStep] = useState(0)
  const [host,setHost] = useState(''), [account,setAccount] = useState('')
  const [cert,setCert] = useState<Certificate|null>(null), [verified,setVerified] = useState(false)
  const [found,setFound] = useState<Discovery|null>(null), [included,setIncluded] = useState<string[]>([])
  const [protecting,setProtecting] = useState<ForestJob[]|null>(null)
  const [busy,setBusy] = useState(false), [error,setError] = useState(''), [attempt,setAttempt] = useState(0)
  const [uncertain,setUncertain] = useState(false), [session,setSession] = useState('')
  const posting = useRef(false)
  const update = <K extends keyof Settings>(key:K,value:Settings[K]) => setSettings(old=>({...old,[key]:value}))
  function resetConnection() {
    setCert(null); setVerified(false); setFound(null); setIncluded([]); setProtecting(null); setError('')
  }
  useEffect(()=>{
    const controller = new AbortController()
    fetch(endpoint+'?view=setup',{signal:controller.signal,cache:'no-store'}).then(async response=>{
      const body = await response.json()
      if(!response.ok) throw new Error(body.error || 'Cannot load VBR accounts.')
      if(!controller.signal.aborted) setSetup(body)
    }).catch(err=>{if(!controller.signal.aborted) setError(err.message)})
    return ()=>controller.abort()
  },[attempt])

  const selected = found?.domainControllers.filter(dc=>included.includes(dc.dcObjectGuid)) ?? []
  const locked = busy || uncertain || Boolean(session)
  const blocked = locked || !setup || (step===0 && (!host.trim() || !account)) || (step===1 && !verified) ||
    (step===2 && !selected.length) || (step===3 && !settingsSchema.safeParse(settings).success)
  async function next() {
    if(!setup || posting.current || blocked) return
    posting.current = true; setBusy(true); setError('')
    const sourceKey = setup.sourceKey
    async function post<T>(input:Record<string,unknown>):Promise<T> {
      const response = await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...input,sourceKey})})
      const body = await response.json()
      if(!response.ok) {
        if(body.uncertain) setUncertain(true)
        throw new Error(body.error || 'VBR rejected the request.')
      }
      return body
    }
    try {
      if(step===0) {
        const current = await post<Certificate>({action:'certificate',serverName:host.trim(),credentialsId:account})
        if(current.thumbprint!==cert?.thumbprint) resetConnection()
        setCert(current)
      }
      if(step===1 && !found) {
        const result = await post<{found:Discovery}>({action:'discover',serverName:host.trim(),credentialsId:account,thumbprint:cert?.thumbprint})
        setFound(result.found); setIncluded(result.found.domainControllers.map(c=>c.dcObjectGuid))
      }
      if(step===2) {
        const result = selected.some(dc=>dc.mapping)
          ? await post<{protecting:ForestJob[]}>({action:'jobs',domainControllers:selected}) : {protecting:[]}
        setProtecting(result.protecting)
      }
      if(step===4 && found) {
        const result = await post<{sessionId:string}>({action:'register',credentialsId:account,settings,confirmed:true,discovery:{...found,domainControllers:selected}})
        setSession(result.sessionId)
      } else setStep(step+1)
    } catch(err) {
      if(step===4 && (err instanceof TypeError || err instanceof SyntaxError)) setUncertain(true)
      setError(err instanceof Error ? err.message : 'VBR could not complete this step.')
    } finally {posting.current=false; setBusy(false)}
  }

  const none = t('None'), pending = '—'
  const accountName = setup?.credentials.find(c=>c.id===account)?.name
  const selectedJobs = setup?.jobs.filter(j=>settings.catchAll.some(c=>c.jobId===j.id)) ?? []
  const schedule = settings.daily ? t('Daily at {time} (server time)',{time:settings.localTime}) : t('Manual')
  const frequency = formatNumber(settings.frequency)+' '+t(settings.unit)
  const enabledTiers = tiers.filter(k=>settings.retention[k]>0).map(k=>t(retentionLabels[k])+' · '+formatNumber(settings.retention[k]))
  const summaryRows = [
    {label:t('Domain controller FQDN'),value:host.trim()||pending},{label:t('VBR credentials'),value:accountName||pending},
    {label:t('Domain controllers'),value:found?formatNumber(selected.length):pending},
    {label:t('Monitoring mode'),value:t(settings.mode)},{label:t('Rescan schedule'),value:schedule},
  ]
  const label = step===4 ? t('Register forest') : step===1 ? t('Discover forest') : t('Next')
  function back(to:number) {if(!locked && to<step) {setError('');setStep(to)}}

  return <InventoryWizard title={t('Add forest')} description={t('Monitor protection across Active Directory forests and their domain controllers.')}
    sourceName={setup?.sourceName} sourceDetail={setup ? 'API '+setup.apiRevision : undefined} cancelHref={home} cancelDisabled={busy}
    steps={stages.map(([label,hint])=>({label:t(label),hint:t(hint)}))} step={step} onStepChange={back} locked={locked}
    summaryTitle={found?.rootDomainFqdn || host.trim() || t('Microsoft Active Directory')} summaryRows={summaryRows}>
    {session ? <InventoryStepPanel title={t('Forest registration accepted')} icon={<CheckCircle2 size={20}/>}>
      <Link className={styles.primary} href={'/vbr/sessions/'+encodeURIComponent(session)}>{t('View session')}<ArrowRight size={14}/></Link>
    </InventoryStepPanel> : <form onSubmit={e=>{e.preventDefault();void next()}}>
      <fieldset disabled={locked} className="m-0 min-w-0 border-0 p-0">
        {step===0 && <InventoryStepPanel title={t('Connection settings')} icon={<KeyRound size={20}/>}>
          <Field label={t('Domain controller FQDN')}><input placeholder="dc01.example.com" required maxLength={253} value={host}
            onChange={e=>{setHost(e.target.value);resetConnection()}}/></Field>
          <Field label={t('VBR credentials')}><select required disabled={!setup} value={account} onChange={e=>{setAccount(e.target.value);resetConnection()}}>
            <option value="">{t('Select an account')}</option>{setup?.credentials.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
          </select></Field>
          {!setup && !error && <p className={styles.muted} role="status">{t('Loading registration options…')}</p>}
          {setup && !setup.credentials.length && <p className={styles.notice}>{t('Add a standard Windows account in VBR to connect to the forest.')}</p>}
          {setup?.complete===false && <p className={styles.notice}>{t('Only part of the credential inventory could be loaded.')}</p>}
          <Field label={t('Description')}><textarea maxLength={1024} value={settings.description} onChange={e=>update('description',e.target.value)}/></Field>
        </InventoryStepPanel>}
        {step===1 && cert && <InventoryStepPanel title={t('LDAPS certificate')} description={host.trim()} icon={<ShieldCheck size={20}/>}>
          <Facts rows={[{label:t('Subject'),value:cert.subject},{label:t('Issued by'),value:cert.issuedBy},{label:t('Expires'),value:formatDate(cert.validBy)},{label:t('Thumbprint'),value:cert.thumbprint}]}/>
          <div className="mt-4"><Toggle label={t('I verified this certificate for the domain controller.')} checked={verified} onChange={setVerified}/></div>
        </InventoryStepPanel>}
        {step===2 && found && setup && <InventoryStepPanel title={t('Domain controllers')} description={found.rootDomainFqdn} icon={<Network size={20}/>}>
          {found.domainControllers.length ? <div className={ops.tableScroll}><table className={ops.table}>
            <thead><tr>{['Include','Domain controller','Domain','Machine mapping'].map(v=><th key={v} scope="col">{t(v)}</th>)}</tr></thead>
            <tbody>{found.domainControllers.map(c=><tr key={c.dcObjectGuid}><td><input type="checkbox" aria-label={t('Include')+' '+c.fqdn}
              checked={included.includes(c.dcObjectGuid)} onChange={e=>setIncluded(e.target.checked?[...included,c.dcObjectGuid]:included.filter(i=>i!==c.dcObjectGuid))}/></td>
              <td>{c.fqdn}</td><td>{c.domainName}</td><td>{mappingName(c.mapping) || t(c.mapping?.type || 'Unmapped')}</td></tr>)}</tbody>
          </table></div> : <p className={styles.notice}>{t('No domain controllers reported.')}</p>}
          {selected.length>0 && <MachineMapping sourceKey={setup.sourceKey} controllers={selected}
            onMap={(id,mapping)=>setFound({...found,domainControllers:found.domainControllers.map(c=>c.dcObjectGuid===id?{...c,mapping}:c)})}/>}
        </InventoryStepPanel>}
        {step===3 && setup && <ForestMonitoring settings={settings} setup={setup} protecting={protecting} update={update}/>}
        {step===4 && found && <InventoryStepPanel title={t('Review registration')} description={found.rootDomainFqdn} icon={<ClipboardList size={20}/>}>
          <Facts rows={[
            {label:t('Domain controller FQDN'),value:host.trim()},{label:t('VBR credentials'),value:accountName || pending},
            ...(settings.description?[{label:t('Description'),value:settings.description}]:[]),
            {label:t('LDAPS certificate'),value:cert?.thumbprint || pending},
            {label:t('Monitoring mode'),value:t(settings.mode)},{label:t('Backup frequency'),value:frequency},
            {label:t('Required backups per retention tier'),value:enabledTiers.join(', ')||none},
            {label:t('Require every domain controller to meet the SLA'),value:settings.requireAll?t('Yes'):t('No')},
            {label:t('Protecting jobs'),value:protecting?.map(j=>j.jobName).join(', ') || none},
            ...(settings.mode==='Active' ? [
              {label:t('Catch-all backup jobs'),value:selectedJobs.map(j=>j.name).join(', ') || none},
              {label:t('Install Veeam Agent on unprotected controllers'),value:settings.installAgents?t('Yes'):t('No')},
              ...(settings.installAgents?[{label:t('Agent installation account'),value:setup?.credentials.find(c=>c.id===settings.installCredentials)?.name || pending}]:[]),
            ] : []),
            {label:t('Rescan schedule'),value:schedule},{label:t('Rescan after registration'),value:settings.rescan?t('Yes'):t('No')},
          ]}/>
          <details className={styles.selectedList}><summary>{t('Domain controllers')} · {formatNumber(selected.length)}</summary>
            <ul>{selected.map(dc=><li key={dc.dcObjectGuid} className={styles.object}><div><strong>{dc.fqdn}</strong><small>{dc.domainName} · {mappingName(dc.mapping) || t(dc.mapping?.type||'Unmapped')}</small></div></li>)}</ul>
          </details>
        </InventoryStepPanel>}
      </fieldset>
      {error && <div role="alert" className={styles.error}>{t(error)} {!setup && <button type="button" className={styles.button} onClick={()=>{setError('');setAttempt(n=>n+1)}}>{t('Retry')}</button>}</div>}
      <InventoryWizardActions onBack={step>0?()=>back(step-1):undefined} disabled={locked}>
        {uncertain ? <Link className={styles.button} href={home}>{t('View forests')}</Link>
          : <button type="submit" className={styles.primary} disabled={blocked}>
            {busy ? <><Loader2 size={14} className={styles.spinner}/>{t('Working…')}</> : <>{label}<ArrowRight size={14}/></>}
          </button>}
      </InventoryWizardActions>
    </form>}
  </InventoryWizard>
}
