'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Network, Server, ClipboardCheck } from 'lucide-react'
import { applicationRequest } from '@/lib/api/application-request'
import { validId } from '@/lib/investigation/model'
import { proxmoxError } from '@/lib/i18n/vbr-errors'
import { observeJobSourceChanges } from '@/lib/job-builder/source-change'
import { useI18n } from '@/components/providers/i18n-provider'
import { InventoryStepPanel, InventoryWizard, InventoryWizardActions } from '@/components/inventory-catalog/inventory-wizard'
import { Field } from '@/components/job-builder/policy-editors'
import s from '@/components/job-builder/builder.module.css'
import { dnsAddresses, initialDraft, NetworkFields, PlacementFields, validNetwork, wholeNumber, type HostOptions, type WorkerDraft, type WorkerOptions } from './proxmox-worker-fields'
import { proxiesHref, workerEndpoint, workerHref, readTab, storeTab, testKey, uncertainWrite, WorkerTestPanel, writeWorker } from './proxmox-worker-test'

type Created = {id: string; name: string; sessionId?: string}
const requestError = 'The request could not be completed.'

export function ProxmoxWorkerWizard() {
  const { t } = useI18n()
  const [revision, setRevision] = useState(0)
  const [loaded, setLoaded] = useState<{revision: number; options?: WorkerOptions; error?: string}>()
  const reload = () => setRevision(n => n + 1)
  useEffect(() => observeJobSourceChanges(() => setRevision(n => n + 1)), [])
  useEffect(() => {
    const controller = new AbortController()
    applicationRequest<WorkerOptions>(workerEndpoint, {signal:controller.signal}).then(options => {
      if (!controller.signal.aborted) setLoaded({revision, options})
    }).catch(cause => { if (!controller.signal.aborted) setLoaded({revision, error:cause.message || requestError}) })
    return () => controller.abort()
  }, [revision])
  if (loaded?.revision === revision && loaded.options) return <WorkerForm key={loaded.options.sourceKey} options={loaded.options} reload={reload}/>
  return <InventoryWizard title={t('New Proxmox VE worker')} parent="proxies" cancelHref={proxiesHref}
    steps={[]} step={0} summaryTitle="Proxmox VE" summaryRows={[]}>
    <InventoryStepPanel title={t('Placement')}>
      {loaded?.revision === revision && loaded.error ? <div role="alert" className={s.error}>{proxmoxError(t,loaded.error)}{' '}
        <button type="button" className={s.button} onClick={reload}>{t('Retry')}</button></div>
        : <p role="status">{t('Loading inventory…')}</p>}
    </InventoryStepPanel>
  </InventoryWizard>
}

function WorkerForm({options, reload}: {options: WorkerOptions; reload: () => void}) {
  const { t } = useI18n()
  const query = useSearchParams()
  const workerParam = query.get('worker')
  const existing = query.get('source') === options.sourceKey && validId(workerParam)
    ? options.workers.find(row => row.id.toLowerCase() === workerParam.toLowerCase()) : undefined
  const [created, setCreated] = useState<Created>()
  const [hostId, setHost] = useState(options.hosts.length === 1 ? options.hosts[0].id : '')
  const [hostVersion, retryHost] = useState(0)
  const [host, setHostOptions] = useState<HostOptions>()
  const [draft, setDraft] = useState<WorkerDraft>()
  const [step, setStep] = useState(0)
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [error, setError] = useState('')
  const [sizing, setSizing] = useState(false)
  const [sizedTasks, setSizedTasks] = useState('')
  const [sizeVersion, retrySize] = useState(0)
  const lock = useRef(false)
  const mounted = useRef(true)
  const needsPlacement = !workerParam && !created
  const tasks = draft?.maxConcurrentTasks ?? ''
  const pendingKey = 'proxmox-worker-create:' + options.sourceKey + ':' + (draft?.name.trim().toLowerCase() || '')
  const selectedHost = options.hosts.find(row => row.id === hostId)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => {
    if (!hostId || !needsPlacement) return
    const controller = new AbortController()
    setError('')
    applicationRequest<HostOptions>(workerEndpoint + '?' + new URLSearchParams({sourceKey:options.sourceKey,hostId}), {signal:controller.signal}).then(data => {
      if (controller.signal.aborted) return
      if (data.sourceKey !== options.sourceKey) throw new Error('The selected backup server changed. Reload and try again.')
      setHostOptions(data)
      setSizedTasks(String(data.defaults.maxConcurrentTasks))
      setDraft(initialDraft(data))
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message || requestError) })
    return () => controller.abort()
  }, [options.sourceKey,hostId,hostVersion,needsPlacement])
  useEffect(() => {
    if (!host || !needsPlacement || !wholeNumber(tasks,2,128) || tasks === sizedTasks) { setSizing(false); return }
    const controller = new AbortController()
    setSizing(true)
    const timer = setTimeout(() => {
      applicationRequest<{cpuCount: number; memoryGb: number}>(workerEndpoint + '?' + new URLSearchParams({sourceKey:options.sourceKey,tasks}), {signal:controller.signal}).then(size => {
        if (controller.signal.aborted) return
        if (!wholeNumber(String(size.cpuCount),1,999) || !wholeNumber(String(size.memoryGb),1,999)) throw new Error(requestError)
        setDraft(old => old ? {...old, cpuCount:String(size.cpuCount), memoryGb:String(size.memoryGb)} : old)
        setSizedTasks(tasks)
        setError('')
      }).catch(cause => { if (!controller.signal.aborted) setError(cause.message || requestError) })
        .finally(() => {if (!controller.signal.aborted) setSizing(false)})
    },250)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [host, needsPlacement, tasks, sizedTasks, options.sourceKey, sizeVersion])

  const change = (change: Partial<WorkerDraft>) => { setDraft(old => old ? {...old,...change}:old);setError('') }
  const move = (index: number) => { if (!lock.current && !uncertain) {setStep(index);setError('')} }
  const duplicate = !!draft?.name.trim() && options.workers.some(worker => worker.name.toLowerCase() === draft.name.trim().toLowerCase())
  const placementValid = !!host && !!draft && !!draft.name.trim() && !duplicate && !!host.storages.find(store => store.id === draft.storageId) &&
    wholeNumber(tasks,2,128) && tasks === sizedTasks && wholeNumber(draft.cpuCount,1,999) && wholeNumber(draft.memoryGb,1,999) &&
    (!draft.vmId || wholeNumber(draft.vmId,100,999999999))
  const networkValid = !!(host && draft && validNetwork(draft,host))
  const storage = host?.storages.find(row=>row.id===draft?.storageId)?.name
  const network = host?.networks.find(row=>row.id===draft?.networkId)?.name
  async function create() {
    if (!draft || !placementValid || !networkValid || lock.current || uncertain || created) return
    if (readTab(pendingKey)) {setUncertain(true); return}
    storeTab(pendingKey,'pending')
    lock.current = true
    setBusy(true); setError('')
    try {
      const result = await writeWorker<{workerId?: string; testSessionId?: string}>({
        action:'create', sourceKey:options.sourceKey, hostId, name:draft.name.trim(), description:draft.description.trim(),
        storageId:draft.storageId, networkId:draft.networkId, maxConcurrentTasks:Number(tasks), cpuCount:Number(draft.cpuCount), memoryGb:Number(draft.memoryGb),
        ...(draft.vmId ? {vmId:Number(draft.vmId)} : {}), ...(draft.vlan ? {vlan:Number(draft.vlan)} : {}),
        dhcp:draft.dhcp, ...(!draft.dhcp ? {ipAddress:draft.ipAddress.trim(),subnetMask:draft.subnetMask.trim(), ...(draft.gateway.trim()?{gateway:draft.gateway.trim()}:{})} : {}),
        automaticDns:draft.automaticDns, dnsServers:draft.automaticDns ? [] : dnsAddresses(draft.dns),
        enableUpdater:draft.enableUpdater, testAfterCreate:true,
      })
      if (!validId(result?.workerId)) throw new Error()
      storeTab(pendingKey,null)
      storeTab(testKey(options.sourceKey,result.workerId),validId(result.testSessionId) ? result.testSessionId : null)
      if (mounted.current) {
        setCreated({id:result.workerId,name:draft.name.trim(),sessionId:validId(result.testSessionId) ? result.testSessionId : undefined})
        window.history.replaceState(null,'',workerHref(options.sourceKey,result.workerId))
      }
    } catch (cause) {
      const unknown = uncertainWrite(cause)
      if (!unknown) storeTab(pendingKey,null)
      if (mounted.current) {
        if (unknown) setUncertain(true)
        else setError(cause instanceof Error ? cause.message : requestError)
      }
    } finally {lock.current=false; if (mounted.current) setBusy(false)}
  }
  const chosen = created || existing
  const attending = !!workerParam || !!created
  const rows = attending ? [] : [
    {label:t('Proxmox VE host'),value:selectedHost?.name || '—'}, {label:t('Storage'),value:storage || '—'},
    {label:t('Network bridge'),value:network || '—'}, {label:t('Concurrent tasks'),value:tasks || '—'},
  ]
  return <InventoryWizard title={t(attending && !created ? 'Test Proxmox VE worker' : 'New Proxmox VE worker')} parent="proxies"
    cancelHref={proxiesHref} cancelDisabled={busy} sourceName={options.sourceName} steps={attending ? [] : ['Placement','Network','Review'].map(label=>({label:t(label)}))}
    step={step} onStepChange={move} locked={busy || uncertain} summaryTitle={chosen ? chosen.name : draft?.name || 'Proxmox VE'} summaryRows={rows}>
    {chosen ? <WorkerTestPanel key={chosen.id} sourceKey={options.sourceKey} workerId={chosen.id} name={chosen.name} created={!!created}
      initialSessionId={created?.sessionId} lastTestSessionId={existing?.lastTestSessionId}/>
    : attending ? <InventoryStepPanel title={t('Test worker')}><p role="alert">{t('This worker is unavailable on the selected backup server.')}</p>
      <InventoryWizardActions><Link href={proxiesHref} className={s.button}>{t('Proxies & workers')}</Link><button type="button" className={s.primary} onClick={reload}>{t('Refresh')}</button></InventoryWizardActions>
    </InventoryStepPanel> : <>
      {step === 0 && <InventoryStepPanel title={t('Placement')} icon={<Server size={18}/>}>
        {options.hosts.length ? <Field label={t('Proxmox VE host')}><select required value={hostId} onChange={event => {
          setHostOptions(undefined);setDraft(undefined);setHost(event.target.value);setError('');setSizedTasks('')
        }}><option value="">{t('Select…')}</option>{options.hosts.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>
        : <p>{t('Register a Proxmox VE host to deploy a worker.')} <Link className={s.link} href="/vbr/inventory/register/proxmox">{t('Configure Proxmox VE')}</Link></p>}
        {host && draft ? <PlacementFields options={host} draft={draft} change={change} sizing={sizing}/>
          : hostId && !error && <p role="status">{t('Loading inventory…')}</p>}
        {duplicate && <p role="alert" className={s.error}>{t('A worker with this name already exists.')}</p>}
      </InventoryStepPanel>}
      {step === 1 && host && draft && <InventoryStepPanel title={t('Network')} icon={<Network size={18}/>}>
        <NetworkFields options={host} draft={draft} change={change}/>
        {!networkValid && draft.networkId && <p className={s.muted}>{t('Check the IPv4 addresses, subnet mask and VLAN tag.')}</p>}
      </InventoryStepPanel>}
      {step === 2 && draft && <InventoryStepPanel title={t('Review')} icon={<ClipboardCheck size={18}/>}>
        <div className={s.reviewGrid}>
          <div className={s.reviewItem}><h3>{t('Placement')}</h3><p>{draft.name.trim()}</p><p>{selectedHost?.name} · {storage}</p>
            <p>{tasks} {t('Concurrent tasks')} · {draft.cpuCount} {t('vCPUs')} · {draft.memoryGb} GiB</p>
            <p>{t('VM ID')} · {draft.vmId || t('Automatic')}</p><p>{t('Allow internet access for worker updates')} · {t(draft.enableUpdater?'Enabled':'Disabled')}</p>
            {draft.description && <p>{draft.description}</p>}
          </div>
          <div className={s.reviewItem}><h3>{t('Network')}</h3><p>{network}</p><p>{t(draft.dhcp?'Automatic (DHCP)':'Static IPv4')}</p>
            {!draft.dhcp && <><p>{draft.ipAddress} · {draft.subnetMask}</p>{draft.gateway && <p>{t('Default gateway')} · {draft.gateway}</p>}</>}
            {draft.vlan && <p>{t('VLAN tag')} · {draft.vlan}</p>}
            <p>{t('DNS servers')} · {draft.automaticDns?t('Automatic (DHCP)'):dnsAddresses(draft.dns).join(', ') || t('None')}</p>
          </div>
        </div>
        <p className={s.muted}>{t('VBR will create the worker VM and start a worker test.')}</p>
      </InventoryStepPanel>}
      {error && <div role="alert" className={s.error}>{proxmoxError(t,error)}{' '}
        {step===0 && <button type="button" className={s.button} onClick={()=>host ? retrySize(n=>n+1) : retryHost(n=>n+1)}>{t('Retry')}</button>}
      </div>}
      {uncertain && <div role="alert" className={s.error}>{t('Worker creation is unconfirmed. Check the worker list before trying again.')}{' '}
        <Link href={proxiesHref} className={s.link}>{t('Proxies & workers')}</Link>{' '}
        <button type="button" className={s.button} onClick={()=>{storeTab(pendingKey,null);setUncertain(false);reload()}}>{t('I checked the worker list')}</button>
      </div>}
      <InventoryWizardActions disabled={busy || uncertain} onBack={step>0?()=>move(step-1):undefined}>
        {step<2 ? <button className={s.primary} type="button" disabled={!(step===0?placementValid:networkValid)} onClick={()=>move(step+1)}>{t('Next')}<ArrowRight size={15}/></button>
          : <button className={s.primary} type="button" disabled={busy||uncertain||!placementValid||!networkValid} onClick={create}>{t(busy?'Sending…':'Create and test worker')}</button>}
      </InventoryWizardActions>
    </>}
  </InventoryWizard>
}
