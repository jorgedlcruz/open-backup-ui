'use client'
// Open Backup UI v1.5.0
import { useEffect, useState } from 'react'
import { Monitor, X } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { applicationRequest } from '@/lib/api/application-request'
import { formatBytes } from '@/lib/utils'
import { Field, Toggle } from './policy-editors'
import s from './builder.module.css'

export const proxmoxJobsEndpoint = '/api/vbr/job-builder/proxmox'
export type NamedChoice = { id: string; name: string }
type VirtualMachine = NamedChoice & { clusterId: string; sizeBytes?: number | null }
export type ProxmoxSelection = VirtualMachine & { type: 'Cluster' | 'VirtualMachine' }
type Inventory = { sourceKey: string; vms: VirtualMachine[] }

function key(item: ProxmoxSelection) { return item.clusterId + ':' + item.type + ':' + item.id }

export function ProxmoxWorkloads({ sourceKey, clusters, selected, onChange }: {
  sourceKey: string; clusters: NamedChoice[]; selected: ProxmoxSelection[]; onChange: (value: ProxmoxSelection[]) => void
}) {
  const { t, formatNumber } = useI18n()
  const [cluster, setCluster] = useState(clusters[0]?.id ?? '')
  const [search, setSearch] = useState('')
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ request: string; vms?: ProxmoxSelection[]; error?: string } | null>(null)
  const request = JSON.stringify([sourceKey, cluster, revision])
  useEffect(() => {
    if (!cluster) return
    const controller = new AbortController()
    const params = new URLSearchParams({ cluster, sourceKey })
    applicationRequest<Inventory>(proxmoxJobsEndpoint + '?' + params, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return
        if (data.sourceKey !== sourceKey) throw new Error('The source changed. Refresh the job builder.')
        setResult({ request, vms: data.vms.filter(vm => vm.clusterId === cluster).map(vm => ({ ...vm, type: 'VirtualMachine' })) })
      }).catch(error => {
        if (!controller.signal.aborted) setResult({ request, error: error.message })
      })
    return () => controller.abort()
  }, [cluster, sourceKey, request])

  const active = result?.request === request ? result : null
  const query = search.trim().toLowerCase()
  const matches = (active?.vms ?? []).filter(vm => vm.name.toLowerCase().includes(query))
  const selectedKeys = new Set(selected.map(key))
  const clusterName = (id: string) => clusters.find(item => item.id === id)?.name ?? ''
  const wholeSource = selected.some(item => item.type === 'Cluster' && item.clusterId === cluster)
  const outsideSource = selected.filter(item => item.clusterId !== cluster)
  function toggle(vm: ProxmoxSelection) {
    onChange(selectedKeys.has(key(vm)) ? selected.filter(item => key(item) !== key(vm)) : [...selected, vm])
  }
  return <>
    <div className={s.fields}>
      <Field label={t('Inventory server')}>
        <select value={cluster} onChange={event => { setCluster(event.target.value); setSearch('') }}>
          {!clusters.length && <option value="">{t('No inventory servers available')}</option>}
          {clusters.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>
      <Field label={t('Search virtual machines')}>
        <input type="search" value={search} onChange={event => setSearch(event.target.value)} />
      </Field>
    </div>
    {cluster && <fieldset disabled={!wholeSource && outsideSource.length >= 500}><Toggle label={t('All VMs on this Proxmox source')}
      detail={t('Includes VMs added to this host or cluster later.')} checked={wholeSource}
      onChange={include => onChange(include
        ? [...outsideSource, { type: 'Cluster', id: cluster, clusterId: cluster, name: clusterName(cluster) }]
        : outsideSource)} /></fieldset>}
    {active?.error ? <div className={s.error} role="alert">{t(active.error)}{' '}
      <button type="button" className={s.button} onClick={() => setRevision(value => value + 1)}>{t('Retry')}</button></div>
      : <div className={s.inventory} aria-label={t('Available inventory')} aria-busy={!!cluster && !active}>
        {!cluster ? <div className={s.empty}>{t('Connect an inventory server in VBR first.')}</div>
        : !active ? <div className={s.loading} role="status">{t('Reading inventory…')}</div>
        : !matches.length ? <div className={s.empty}>{t('No matching virtual machines.')}</div>
        : matches.slice(0, 300).map(vm => <div className={s.object} key={key(vm)}><label>
          <input type="checkbox" checked={wholeSource || selectedKeys.has(key(vm))} disabled={wholeSource || (!selectedKeys.has(key(vm)) && selected.length >= 500)}
            onChange={() => toggle(vm)} />
          <Monitor size={15} aria-hidden /><div><strong>{vm.name}</strong><small>{clusterName(vm.clusterId)}
            {typeof vm.sizeBytes === 'number' && vm.sizeBytes > 0 && <> · {formatBytes(vm.sizeBytes)}</>}</small></div>
        </label></div>)}
      </div>}
    {matches.length > 300 && <p className={s.muted}>{t('Showing 300 of {count} matches. Narrow your search.', { count: formatNumber(matches.length) })}</p>}
    {!!selected.length && <details className={s.selectedList}>
      <summary>{t('Protected scope')} · {formatNumber(selected.length)}</summary>
      {selected.map(vm => <div className={s.object} key={key(vm)}><div><strong>{vm.name}</strong><small>{vm.type === 'Cluster' ? t('All VMs on this Proxmox source') : clusterName(vm.clusterId)}</small></div>
        <button type="button" aria-label={t('Remove {name} from protected scope', { name: vm.name })} onClick={() => toggle(vm)}><X size={15} /></button>
      </div>)}
    </details>}
  </>
}
