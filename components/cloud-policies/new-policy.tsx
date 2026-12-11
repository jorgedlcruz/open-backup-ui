'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { useCallback, useState } from 'react'
import { ArrowLeft, ArrowRight, ExternalLink, Server } from 'lucide-react'
import { applicationRequest } from '@/lib/api/application-request'
import { providerName, workloadName, type PolicyKind } from '@/lib/cloud-policies/model'
import type { PolicySetup } from '@/lib/cloud-policies/setup'
import { useI18n } from '@/components/providers/i18n-provider'
import { Empty, Notice, Panel, useEvidence } from '@/components/investigation/shared'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import ops from '@/components/operations/operations.module.css'
import styles from './policies.module.css'

const groupLabels: Record<string, string> = {
  VirtualMachines: 'Virtual machines', Databases: 'Databases', CloudShares: 'Cloud shares', VirtualNetworks: 'Virtual networks',
}

export function NewCloudPolicy({ kind }: { kind: PolicyKind }) {
  const { t } = useI18n()
  const [revision, setRevision] = useState(0)
  const [workload, setWorkload] = useState('')
  const [applianceTag, setApplianceTag] = useState('')
  const [step, setStep] = useState(1)
  const load = useCallback((signal: AbortSignal) => applicationRequest<PolicySetup>('/api/vbr/cloud-policies?view=setup&kind=' + kind, { signal }), [kind])
  const { data, error } = useEvidence(load, revision)
  const type = data?.workloads.find(row => row.workloadType === workload)
  const candidates = data?.appliances.filter(item => item.type === type?.platform) ?? []
  const appliance = candidates.find(row => row.tag === applianceTag)
  return <main className={ops.console}>
    <Link className={ops.backLink} href={'/vbr/jobs/cloud-policies?kind=' + kind}><ArrowLeft size={14}/>{t('Cloud policies')}</Link>
    <header className={ops.header}><div><h1>{t('New cloud policy')}</h1><p>{t(kind === 'sla-based' ? 'SLA-based' : 'Schedule-based')}</p></div></header>
    {error ? <><Notice error>{error}</Notice><Button onClick={() => setRevision(x => x + 1)} variant="outline">{t('Retry')}</Button></>
      : !data ? <DataLoading status={t('Loading cloud appliances and workloads…')}/>
      : !data.workloads.length ? <Panel title="Workload type"><Empty>{t('VBR reported no compatible workloads for this policy type.')}</Empty>
        <div className={styles.stepActions}><Button variant="outline" asChild><Link href="/vbr/inventory">{t('Inventory')}<ArrowRight size={14}/></Link></Button></div></Panel>
      : <div className={styles.stack}><nav className={styles.steps} aria-label={t('New cloud policy')}>
        {['Workload type','Backup appliance','Provider configuration'].map((label, i) => <button key={label} disabled={i + 1 >= step} aria-current={i + 1 === step ? 'step' : undefined} onClick={() => setStep(i + 1)}>{i + 1}. {t(label)}</button>)}</nav>
        {step === 1 && <Panel title="Workload type"><div className={styles.choiceGroups}>
          {[...new Set(data.workloads.map(row => row.workloadGroup))].map(group => <fieldset key={group}>
            <legend>{t(groupLabels[group] ?? group)}</legend><div className={styles.options}>{data.workloads.filter(row => row.workloadGroup === group).map(row =>
              <label key={row.workloadType}><input type="radio" name="workload" checked={row.workloadType === workload} onChange={() => {setWorkload(row.workloadType);setApplianceTag('')}}/>
                <span>{workloadName(row.workloadType)}<small>{providerName(row.platform)}</small></span></label>
            )}</div></fieldset>)}</div><div className={styles.stepActions}><Button disabled={!type} onClick={() => {if (candidates.length === 1) setApplianceTag(candidates[0].tag); setStep(2)}}>{t('Next')}<ArrowRight size={14}/></Button></div></Panel>}
        {step === 2 && type && <Panel title="Backup appliance"><fieldset className={styles.choiceGroups}><legend className="sr-only">{t('Select a backup appliance')}</legend>
          <div className={styles.options}>{candidates.map(row => <label key={row.tag}><input type="radio" name="appliance" checked={row.tag === applianceTag} onChange={() => setApplianceTag(row.tag)}/><Server size={15}/><span>{row.name}<small>{providerName(row.type)}</small></span></label>)}</div></fieldset>
          <div className={styles.stepActions}><Button variant="outline" onClick={() => setStep(1)}>{t('Back')}</Button><Button disabled={!appliance} onClick={() => setStep(3)}>{t('Next')}<ArrowRight size={14}/></Button></div></Panel>}
        {step === 3 && type && appliance && <Panel title="Provider configuration"><dl className={styles.facts}>
          <div><dt>{t('Workload type')}</dt><dd>{workloadName(type.workloadType)}</dd></div><div><dt>{t('Backup appliance')}</dt><dd>{appliance.name}</dd></div></dl>
          <p className={styles.description}>{t('In VBR, choose New Policy, then select {workload} and {appliance} to configure the scope, schedule, and retention.', {workload: workloadName(type.workloadType), appliance: appliance.name})}</p>
          <div className={styles.stepActions}><Button variant="outline" onClick={() => setStep(2)}>{t('Back')}</Button><Button asChild><a href={data.consoleUrl}>{t('Continue in VBR')}<ExternalLink size={14}/></a></Button></div></Panel>}
      </div>}
  </main>
}
