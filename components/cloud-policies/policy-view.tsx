'use client'
// Open Backup UI v1.5.0
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ArrowRight, ExternalLink, RefreshCw } from 'lucide-react'
import { applicationRequest } from '@/lib/api/application-request'
import { availableActions, policyDetailHref, policyKinds, policyTierNames, reportingPeriods, workloadName, type CloudPolicy, type CloudPolicySnapshot, type PolicyAction, type PolicyKind, type ReportingPeriod } from '@/lib/cloud-policies/model'
import { PolicyGrid, PolicyStatus } from './policy-grid'
import { useI18n } from '@/components/providers/i18n-provider'
import { useDisplayFormat } from '@/components/providers/use-display-format'
import { Empty, Notice, Panel, useEvidence, useRefresh } from '@/components/investigation/shared'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import ops from '@/components/operations/operations.module.css'
import styles from './policies.module.css'

const base = '/vbr/jobs/cloud-policies'
const api = '/api/vbr/cloud-policies'
const kindLabels = { 'schedule-based': 'Schedule-based', 'sla-based': 'SLA-based' }
const actionLabels = { start: 'Start policy', stop: 'Stop policy', enable: 'Enable policy', disable: 'Disable policy' }
function listUrl(kind: PolicyKind, period: ReportingPeriod) {
  return kind === 'schedule-based' ? base : base + '?kind=sla-based&period=' + period
}
export function CloudPolicyView({ kind, period, id }: { kind: PolicyKind; period: ReportingPeriod; id?: string }) {
  const { t } = useI18n()
  const router = useRouter()
  const { revision, refresh } = useRefresh()
  const query = new URLSearchParams({ kind, period, ...(id ? { id } : {}) }).toString()
  const load = useCallback((signal: AbortSignal) => applicationRequest<CloudPolicySnapshot>(api + '?' + query, { signal }), [query])
  const { data, error, loading } = useEvidence(load, revision)
  const selected = id ? data?.policies[0] : undefined
  return <main className={ops.console}>
    {id && <Link className={ops.backLink} href={listUrl(kind, period)}><ArrowLeft size={14}/>{t('Cloud policies')}</Link>}
    <header className={ops.header}><div><h1>{selected?.name || t(id ? 'Policy details' : 'Cloud policies')}</h1>
      {selected && <p>{t(kindLabels[kind])} · {workloadName(selected.workload)} · {selected.appliance}</p>}
    </div><div className={ops.headerControls}>
      {!id && data && !error && <Button size="sm" asChild><Link href={base + '/new?kind=' + kind}>{t('New policy')}</Link></Button>}
      {data && !error && <Button variant="outline" size="sm" asChild><a href={data.consoleUrl} target="_blank" rel="noopener noreferrer">{t('Open in VBR')}<ExternalLink size={14}/></a></Button>}
      <Button variant="outline" size="sm" onClick={refresh} disabled={loading}><RefreshCw size={14} className={loading ? 'animate-spin' : ''}/>{t('Refresh')}</Button>
    </div></header>
    {!id && <div className={ops.toolbar}><nav aria-label={t('Policy type')} className={ops.tabs}>{policyKinds.map(option =>
      <Link key={option} className={ops.tab + (option === kind ? ' ' + ops.selectedTab : '')} aria-current={option === kind ? 'page' : undefined} href={listUrl(option, period)}>{t(kindLabels[option])}</Link>
    )}</nav></div>}
    {kind === 'sla-based' && <label className={styles.period}>{t('Reporting period')} <select value={period} onChange={event => {
      const next = event.target.value as ReportingPeriod
      router.push(id ? policyDetailHref(kind, next, id) : listUrl(kind, next))
    }}>{reportingPeriods.map(option => <option key={option} value={option}>{t(option)}</option>)}</select></label>}
    {error ? <Notice error>{error}</Notice> : !data ? <DataLoading status={t('Loading cloud policies…')}/> : selected
      ? <PolicyDetails key={data.sourceKey + selected.id} policy={selected} kind={kind} period={period} sourceKey={data.sourceKey} refresh={refresh}/>
      : <PolicyGrid policies={data.policies} kind={kind} period={period}/>}
  </main>
}

function PolicyDetails({ policy, kind, period, sourceKey, refresh }: { policy: CloudPolicy; kind: PolicyKind; period: ReportingPeriod; sourceKey: string; refresh: () => void }) {
  const { t, formatNumber } = useI18n()
  const { date } = useDisplayFormat()
  const [action, setAction] = useState<PolicyAction | null>(null)
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [failed, setFailed] = useState(false)
  const actions = availableActions(policy, kind)
  const extras: [string, string | number | undefined][] = [
    ['Appliance', policy.appliance], ['Workload type', workloadName(policy.workload)],
    ['Synchronization state', policy.syncState], ['Priority', policy.priority],
    ['Created', policy.created && date(policy.created)], ['Created by', policy.createdBy],
    ['Modified', policy.modified && date(policy.modified)], ['Modified by', policy.modifiedBy], ['Policy ID', policy.id],
  ]
  if (kind === 'schedule-based') extras.unshift(
    ['Last run', policy.lastRun && date(policy.lastRun)], ['Duration', policy.lastDuration], ['Next run', policy.nextRun && date(policy.nextRun)],
    ['Schedule', policy.schedule.length ? policy.schedule.map(value => t(value)).join(', ') : policy.scheduleConfigured == null ? undefined : t(policy.scheduleConfigured ? 'Configured' : 'Not configured')],
    ['Protected instances', policy.protectedCount], ['Excluded items', policy.excludedCount],
  )
  async function confirm() {
    if (!action || pending) return
    setPending(true); setFeedback('')
    try {
      await applicationRequest(api, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: policy.id, sourceKey, kind, action }) })
      setFeedback(t('VBR accepted the policy action.'))
      setFailed(false)
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : t('VBR could not confirm the operation. Check Sessions before trying again.'))
      setFailed(true)
    } finally { setPending(false); setAction(null); refresh() }
  }
  const sla = kind === 'sla-based'
  const tiers = sla ? policyTierNames.slice(0,4).map(name=>policy.tiers.find(tier=>tier.name===name) ?? {name,status:'Not reported'}) : policy.tiers
  const supported = tiers.filter(tier=>tier.status!=='NotSupported')
  const unsupported = tiers.filter(tier=>tier.status==='NotSupported')
  return <div className={styles.detailLayout}><Panel title="Protection tiers" action={sla ? <span className={ops.source}>{t(period)}</span> : undefined}>
    {!supported.length && !unsupported.length ? <Empty>{t('VBR has not reported protection tier results for this period.')}</Empty> :
      <><ul className={styles.tierList}>{supported.map(tier=><li key={tier.name}>
        <strong>{t(tier.name==='Replica'?'Snapshot replica':tier.name)}</strong>
        <div className={styles.tierOutcome}>
          {tier.sla != null && <div className={styles.slaReading}>
            <span>{formatNumber(tier.sla / 100,{style:'percent',maximumFractionDigits:2})}</span>
            <progress max={100} value={tier.sla} aria-label={t('{tier} SLA',{tier:t(tier.name)})} data-missed={tier.status==='MissedSla'}/>
          </div>}<PolicyStatus value={tier.status}/></div>
      </li>)}</ul>{unsupported.length>0 && <details className={styles.unsupported}><summary>{t('Not applicable')} ({formatNumber(unsupported.length)})</summary>
        <p>{unsupported.map(tier=>t(tier.name==='Replica'?'Snapshot replica':tier.name)).join(' · ')}</p></details>}</>}
  </Panel><Panel title="Policy summary" action={<div className={styles.controls}>
    {actions.map(value => <Button disabled={pending} key={value} variant="outline" size="sm" onClick={() => {setAction(value); setFeedback('')}}>{t(actionLabels[value])}</Button>)}
  </div>}>
    {action && <div className={styles.confirm}><strong>{t(actionLabels[action])} · {policy.name}</strong>
      <Button size="sm" onClick={confirm} disabled={pending}>{t('Confirm')}</Button><Button size="sm" variant="ghost" onClick={() => setAction(null)} disabled={pending}>{t('Cancel')}</Button></div>}
    {feedback && <p className={styles.message} role={failed ? 'alert' : 'status'}>{feedback}</p>}
    {policy.description && <p className={styles.description}>{policy.description}</p>}
    <dl className={styles.facts}><div><dt>{t('State')}</dt><dd>{t(policy.enabled ? 'Enabled' : 'Disabled')}</dd></div>
      {!sla && <div><dt>{t('Last result')}</dt><dd><PolicyStatus value={policy.result || 'Not reported'}/></dd></div>}
      {extras.filter(([,value]) => value != null).map(([key, value]) => <div key={key}><dt>{t(key)}</dt><dd>{typeof value === 'number' ? formatNumber(value) : value}</dd></div>)}
    </dl>
    {policy.uniqueId && <div className={styles.related}><Link className={styles.policyLink} href={'/vbr/protected-data?cloudPolicy='+encodeURIComponent(policy.uniqueId)}>{t('Protected Data')}<ArrowRight size={14}/></Link></div>}
  </Panel></div>
}
