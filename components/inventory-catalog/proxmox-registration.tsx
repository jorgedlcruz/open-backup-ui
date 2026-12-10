'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { useCallback, useId, useRef, useState, type FormEvent } from 'react'
import { ArrowRight, Check, CircleCheck, Network, Plus, Server, ShieldCheck, TriangleAlert } from 'lucide-react'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { vbrError } from '@/lib/i18n/vbr-errors'
import type { Translator } from '@/lib/i18n/presentation'
import type { Option } from '@/lib/inventory-catalog/registration'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Loading, Notice, useEvidence } from '@/components/investigation/shared'
import builder from '@/components/job-builder/builder.module.css'
import { InventoryWizard, InventoryStepPanel, InventoryWizardActions } from './inventory-wizard'
import { InventoryCredentialForm } from './vmware-credential-form'
import { ProxmoxSourceFields, type ProxmoxConnectionFields, type ProxmoxCredentialOption } from './proxmox-registration-fields'
import { normalizeProxmoxAddress, proxmoxInventoryHref } from '@/lib/inventory-catalog/proxmox-enrollment'
import styles from './registration.module.css'

const endpoint = '/api/vbr/inventory-catalog/register/proxmox'
type Options = { sourceKey: string; sourceName: string; credentials: ProxmoxCredentialOption[] }
type KeyReview = { reviewId: string; ssh: { trusted: boolean; fingerprint: string; keyType: string | null; keySize: number | null } }
type ClusterNode = { name: string; host: string; trusted: boolean; thumbprint: string | null; issue?: 'unavailable' | 'experimental' }
type ClusterReview = { reviewId: string; nodes: ClusterNode[] }

function loadOptions(signal?: AbortSignal) {
  return applicationRequest<Options>(endpoint, { signal })
}

function request<T>(body: Record<string, unknown>) {
  return applicationRequest<T>(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

function proxmoxError(t: Translator, message: string) {
  const rejected = /^The Proxmox VE plug-in rejected the request \(HTTP (\d{3})\)\.$/.exec(message)
  if (rejected) return t('The Proxmox VE plug-in rejected the request (HTTP {status}).', { status: rejected[1] })
  return t(vbrError(t, message))
}

function NodeStorage({ node, sourceKey, reviewId, value, disabled, onChange, onLoadingChange }: {
  node: ClusterNode; sourceKey: string; reviewId: string; value: string; disabled: boolean; onChange: (id: string) => void
  onLoadingChange: (loading: boolean) => void
}) {
  const { t } = useI18n()
  const [choices, setChoices] = useState<Option[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  async function load() {
    if (pending.current || disabled) return
    pending.current = true
    setLoading(true)
    onLoadingChange(true)
    setError('')
    try {
      const response = await request<{ storages: Option[] }>({ action: 'storage', sourceKey, reviewId, node: node.name })
      if (!Array.isArray(response.storages)) throw new Error(t('Snapshot storage is unavailable.'))
      setChoices(response.storages)
    } catch (cause) {
      setError(cause instanceof Error ? proxmoxError(t, cause.message) : t('Snapshot storage is unavailable.'))
    } finally {
      pending.current = false
      setLoading(false)
      onLoadingChange(false)
    }
  }
  return <div className={styles.nodeStorage}>
    {choices?.length ? <label className={builder.field}>
      <span>{t('Snapshot storage')}</span><select aria-label={t('Snapshot storage for {node}', { node: node.name })}
        disabled={disabled} value={value} onChange={event => onChange(event.target.value)}>
        <option value="">{t('Automatic')}</option>
        {choices.map(choice => <option key={choice.id} value={choice.id}>{choice.name}</option>)}
      </select></label> : <div className={builder.field}>
      <span>{t('Snapshot storage')}</span><span>{t('Automatic')}</span>
    </div>}
    {!choices && <Button type="button" size="sm" variant="outline" disabled={disabled || loading} onClick={load}
      aria-label={t('Choose storage for {node}', { node: node.name })}>
      {loading ? t('Loading…') : t('Choose storage')}
    </Button>}
    {choices?.length === 0 && <small>{t('No alternative snapshot storage was reported.')}</small>}
    {error && <small role="alert">{error}</small>}
  </div>
}

export function ProxmoxRegistration() {
  const { t } = useI18n()
  const [revision, setRevision] = useState(0)
  const load = useCallback((signal: AbortSignal) => loadOptions(signal), [])
  const { data, error, loading } = useEvidence(load, revision)
  if (data && !error && !loading) return <ClusterForm key={data.sourceKey} options={data}/>
  return <InventoryWizard title={t('Configure Proxmox VE')} steps={[]} step={0} summaryTitle="Proxmox VE" summaryRows={[]}>
    {loading && <Loading>{t('Loading registration options…')}</Loading>}
    {error && <><Notice error>{proxmoxError(t, error)}</Notice>
      <Button type="button" variant="outline" onClick={() => setRevision(value => value + 1)}>{t('Retry')}</Button></>}
  </InventoryWizard>
}

function ClusterForm({ options }: { options: Options }) {
  const { t, formatNumber } = useI18n()
  const [values, setValues] = useState<ProxmoxConnectionFields>({ address: '', port: '8006', credentialId: '', description: '' })
  const [credentials, setCredentials] = useState(options.credentials)
  const [editing, setEditing] = useState(false)
  const [keyReview, setKeyReview] = useState<KeyReview | null>(null)
  const [cluster, setCluster] = useState<ClusterReview | null>(null)
  const [keyAccepted, setKeyAccepted] = useState(false)
  const [nodesAccepted, setNodesAccepted] = useState(false)
  const [warningsAccepted, setWarningsAccepted] = useState(false)
  const [storage, setStorage] = useState<Record<string, string>>({})
  const [loadingStorage, setLoadingStorage] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [session, setSession] = useState<{ id: string; inventoryHref: string } | null>(null)
  const [uncertain, setUncertain] = useState(false)
  const pending = useRef(false)
  const formId = useId()
  const addButton = useRef<HTMLButtonElement>(null)
  const step = cluster ? 2 : keyReview ? 1 : 0
  const locked = busy || loadingStorage || uncertain || !!session
  const sourceKey = options.sourceKey
  const account = credentials.find(item => item.id === values.credentialId)
  const steps = [{ label: t('Connection settings') }, { label: t('SSH host key') }, { label: t('Cluster review') }]
  const summary = [{ label: t('Platform'), value: 'Proxmox VE' }]
  if (account) summary.push({ label: t('SSH credentials'), value: account.name })
  if (cluster) summary.push({ label: t('Cluster nodes'), value: formatNumber(cluster.nodes.length) })
  const requiresNodeTrust = cluster?.nodes.some(node => !node.issue && !node.trusted) ?? false
  const hasNodeWarnings = cluster?.nodes.some(node => !!node.issue) ?? false

  function resetReview(index: number) {
    setCluster(null)
    setNodesAccepted(false)
    setWarningsAccepted(false)
    setStorage({})
    if (index === 0) {
      setKeyReview(null)
      setKeyAccepted(false)
    }
  }

  function back(index: number) {
    if (locked) return
    setError('')
    resetReview(index)
  }

  function closeAccountForm() {
    setEditing(false)
    requestAnimationFrame(() => addButton.current?.focus())
  }

  async function advance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending.current || locked || editing) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      if (!keyReview) {
        const address = normalizeProxmoxAddress(values.address)
        const port = address?.port ?? Number(values.port)
        if (!address || !Number.isInteger(port) || port < 1 || port > 65535 || !account) {
          throw new Error(t('Enter a valid node address and management port, and choose SSH credentials.'))
        }
        const result = await request<KeyReview>({ action: 'checkSsh', sourceKey, host: address.host, port,
          credentialsId: account.id, description: values.description.trim() })
        if (!result.reviewId || !result.ssh?.fingerprint) throw new Error(t('VBR did not return the SSH host key.'))
        setValues(current => ({ ...current, address: address.host, port: String(port) }))
        setKeyReview(result)
        setKeyAccepted(false)
      } else if (!cluster) {
        if (!keyReview.ssh.trusted && !keyAccepted) return
        const result = await request<ClusterReview>({ action: 'discover', sourceKey, reviewId: keyReview.reviewId })
        if (!result.reviewId || !result.nodes?.length || result.nodes.every(node => node.issue === 'unavailable') ||
          result.nodes.some(node => !node.name || !node.host ||
            (node.issue ? !['unavailable', 'experimental'].includes(node.issue) : !node.trusted && !node.thumbprint))) {
          throw new Error(t('VBR could not verify every cluster node. Check the node connections and retry discovery.'))
        }
        setCluster(result)
        setNodesAccepted(false)
        setWarningsAccepted(false)
        setStorage({})
      } else {
        if ((requiresNodeTrust && !nodesAccepted) || (hasNodeWarnings && !warningsAccepted)) return
        const result = await request<{ sessionId: string }>({ action: 'register', sourceKey, reviewId: cluster.reviewId, storageByNode: storage,
          ...(hasNodeWarnings && warningsAccepted ? { acceptNodeWarnings: true } : {}) })
        if (!result.sessionId) throw new Error()
        setSession({ id: result.sessionId, inventoryHref: proxmoxInventoryHref(values.address, cluster.nodes, sourceKey, Date.now()) })
      }
    } catch (cause) {
      const uncertainWrite = !!cluster && (!(cause instanceof ApplicationRequestError) || cause.kind === 'network' ||
        (cause.uncertain ?? (cause.status >= 500 || cause.status < 300)))
      if (uncertainWrite) {
        setUncertain(true)
        setError(t('Check VBR sessions before submitting again. The registration outcome is unknown.'))
      } else {
        if (keyReview && cause instanceof ApplicationRequestError && (cluster || cause.status === 409)) {
          // A rejected final submission consumes the review. Check the entry node again to obtain current proof.
          resetReview(0)
        }
        setError(cause instanceof Error ? proxmoxError(t, cause.message) : t('The request could not be completed.'))
      }
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <InventoryWizard title={t('Configure Proxmox VE')} sourceName={options.sourceName} steps={steps} step={step}
    onStepChange={back} locked={locked} cancelDisabled={busy} summaryTitle={normalizeProxmoxAddress(values.address)?.host || t('Proxmox VE cluster')}
    summaryRows={summary}>
    {session ? <InventoryStepPanel title={t('Registration submitted')} icon={<CircleCheck size={19}/>}
      description={t('VBR accepted the Proxmox VE cluster registration.')}>
      <dl className={styles.review}><div><dt>{t('Session ID')}</dt><dd>{session.id}</dd></div></dl>
      <div className={builder.actions + ' ' + styles.resultActions}>
        <Button asChild><Link href={session.inventoryHref}>{t('View inventory')}<ArrowRight size={15}/></Link></Button>
        <Button asChild variant="outline"><Link href="/vbr/sessions">{t('View sessions')}</Link></Button>
      </div>
    </InventoryStepPanel> : <div className={styles.blocks}>
      {step === 0 && <InventoryStepPanel title={steps[0].label} icon={<Server size={18}/>}>
        <form id={formId} onSubmit={advance}>
          <ProxmoxSourceFields values={values} accounts={credentials} disabled={locked || editing}
            credentialAction={!editing && <Button type="button" size="sm" variant="outline" className={styles.credentialAction} ref={addButton}
              disabled={locked} onClick={() => { setEditing(true); setError('') }}>
              <Plus aria-hidden size={15}/>{t('Add credentials')}
            </Button>}
            onChange={next => { setValues(next); setError('') }}/>
        </form>
        {editing && <InventoryCredentialForm sourceKey={sourceKey} proxmox={{ load: loadOptions }} busy={busy} onBusyChange={setBusy}
          onSaved={item => {
            setCredentials(current => [item, ...current.filter(row => row.id !== item.id)])
            setValues(current => ({ ...current, credentialId: item.id }))
            closeAccountForm()
          }}
          onRefresh={items => {
            setCredentials(items)
            if (!items.some(row => row.id === values.credentialId)) setValues(current => ({ ...current, credentialId: '' }))
            closeAccountForm()
          }} onCancel={closeAccountForm}/>}
      </InventoryStepPanel>}
      {step === 1 && keyReview && <InventoryStepPanel title={steps[1].label} icon={<ShieldCheck size={18}/>}
        description={t('Verify the SSH host key before VBR uses the selected account to discover cluster nodes.')}>
        <form id={formId} onSubmit={advance}>
          <dl className={styles.review}>
            <div><dt>{t('Host')}</dt><dd>{values.address}</dd></div>
            {keyReview.ssh.keyType && <div><dt>{t('Key type')}</dt><dd>{keyReview.ssh.keyType}</dd></div>}
            {keyReview.ssh.keySize != null && <div><dt>{t('Key size')}</dt><dd>{formatNumber(keyReview.ssh.keySize)}</dd></div>}
            <div><dt>{t('Fingerprint')}</dt><dd><code dir="ltr" className={styles.thumbprint}>{keyReview.ssh.fingerprint}</code></dd></div>
          </dl>
          {keyReview.ssh.trusted ? <p className={styles.certNote}>{t('VBR trusts this host key.')}</p>
            : <label className={styles.certTrust}><input type="checkbox" required checked={keyAccepted} disabled={locked}
              onChange={event => setKeyAccepted(event.target.checked)}/>{t('Trust this SSH host key')}</label>}
        </form>
      </InventoryStepPanel>}
      {cluster && <InventoryStepPanel title={steps[2].label} icon={<Network size={18}/>}
        description={t('Review the discovered nodes and snapshot storage. Registering the cluster deploys the Veeam service on its nodes.')}>
        <form id={formId} onSubmit={advance}>
          <ul className={styles.clusterNodes}>{cluster.nodes.map(node => <li key={node.name}>
            <div className={styles.nodeIdentity}><Server aria-hidden size={16}/><strong>{node.name}</strong>
              {node.name !== node.host && <span>{node.host}</span>}</div>
            <dl className={styles.review}>
              {!node.issue && node.thumbprint && <div><dt>{t('TLS thumbprint')}</dt><dd><code dir="ltr" className={styles.thumbprint}>{node.thumbprint}</code></dd></div>}
              {node.issue ? <div><dt>{t('Connection status')}</dt><dd className={styles.nodeWarning}>
                <TriangleAlert size={13} aria-hidden/>{node.issue === 'unavailable' ? t('Unavailable') : t('Experimental version')}</dd></div>
                : <div><dt>{t('Certificate status')}</dt><dd>{node.trusted ? t('Trusted') : t('Requires approval')}</dd></div>}
            </dl>
            {node.issue === 'unavailable' ? <dl className={styles.review}><div><dt>{t('Snapshot storage')}</dt><dd>{t('Automatic')}</dd></div></dl>
              : <NodeStorage key={cluster.reviewId} node={node} reviewId={cluster.reviewId} sourceKey={sourceKey} disabled={locked}
              onLoadingChange={setLoadingStorage}
              value={Object.hasOwn(storage, node.name) ? storage[node.name] : ''}
              onChange={id => setStorage(current => {
                const result = { ...current, [node.name]: id }
                if (!id) delete result[node.name]
                return result
              })}/>}
          </li>)}</ul>
          {requiresNodeTrust && <label className={styles.certTrust}><input type="checkbox" required checked={nodesAccepted}
            disabled={locked} onChange={event => setNodesAccepted(event.target.checked)}/>{t('Trust the listed node certificates')}</label>}
          {hasNodeWarnings && <label className={styles.certTrust}><input type="checkbox" required checked={warningsAccepted}
            disabled={locked} onChange={event => setWarningsAccepted(event.target.checked)}/>
            {t('I have reviewed the node warnings and want to register the entire cluster.')}</label>}
        </form>
      </InventoryStepPanel>}
      {error && <div role="alert" className={styles.formError}><TriangleAlert size={17} aria-hidden/><div>{error}
        {uncertain && <Link className={builder.link} href="/vbr/sessions">{t('View sessions')}</Link>}</div></div>}
      <InventoryWizardActions disabled={locked} onBack={step > 0 ? () => back(step - 1) : undefined}>
        <Button form={formId} type="submit" disabled={locked || editing || (step === 0 && !credentials.length) ||
          (step === 1 && !keyReview?.ssh.trusted && !keyAccepted) ||
          (step === 2 && ((requiresNodeTrust && !nodesAccepted) || (hasNodeWarnings && !warningsAccepted)))}>
          {step === 0 ? (busy ? t('Checking…') : t('Check SSH host key')) : step === 1 ? (busy ? t('Discovering…') : t('Discover cluster'))
            : (busy ? t('Submitting…') : t('Register cluster'))}
          {step === 2 ? <Check size={15} aria-hidden/> : <ArrowRight size={15} aria-hidden/>}
        </Button>
      </InventoryWizardActions>
    </div>}
  </InventoryWizard>
}
