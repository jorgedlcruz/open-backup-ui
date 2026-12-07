'use client'
// Open Backup UI v1.4.0

import { useState } from 'react'
import { ArrowRight, FlaskConical } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { modelScenario, type DeploymentInsights, type DeploymentJobInsight, type TransportMode } from '@/lib/deployment-insights/model'
import { useDisplayUnits } from './performance'
import styles from './insights.module.css'

export function Scenario({ model, job }: { model: DeploymentInsights; job?: DeploymentJobInsight }) {
  const { t } = useI18n()
  const [selection, setSelection] = useState(''), [tab,setTab] = useState<'slots'|'transport'>('slots')
  const candidates = (job ? [job] : model.jobs).filter(item => item.path==='vmware')
  const selected = candidates.find(item => item.id === selection)
    ?? candidates.find(item => item.diskCountComplete && item.diskCount && item.eligibleSlots) ?? candidates[0]
  return <section className={styles.panel} aria-labelledby="deployment-scenario">
    <div className={styles.panelHead}><h2 id="deployment-scenario"><FlaskConical size={17} />{t('What if?')}</h2><span className={styles.sub}>{t('Read-only planning')}</span></div>
    <div className={styles.body}>
      {selected ? <>
        <label className={styles.field}>{t('Model a job')}<select value={selected.id} onChange={e => setSelection(e.target.value)} disabled={!!job}>{candidates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <div className={styles.scenarioTabs}><div className={styles.segmented} role="group" aria-label={t('Scenario')}>
          <button aria-pressed={tab === 'slots'} onClick={() => setTab('slots')}>{t('Add proxy capacity')}</button>
          <button aria-pressed={tab === 'transport'} onClick={() => setTab('transport')}>{t('Change transport')}</button>
        </div></div>
        <JobScenario key={selected.id} model={model} selected={selected} tab={tab} />
      </> : <p className={styles.empty}>{t('No jobs available to model.')}</p>}
    </div>
  </section>
}

const modes:TransportMode[] = ['NBD','HotAdd','SAN']

function JobScenario({ model, selected, tab }: { model: DeploymentInsights; selected: DeploymentJobInsight; tab:'slots'|'transport' }) {
  const { t, formatNumber } = useI18n(), { rate } = useDisplayUnits()
  const [additionalProxies,setAdditionalProxies] = useState(1)
  const [perProxy,setPerProxy] = useState(() => {
    const observed = model.proxies.filter(proxy=>proxy.online && !proxy.disabled && /viproxy|vmware/i.test(proxy.type))
      .flatMap(proxy=>proxy.maxTasks && proxy.maxTasks>0 ? [proxy.maxTasks] : []).sort((a,b)=>a-b)
    return String(observed[Math.floor(observed.length/2)] ?? 4)
  })
  const slots = additionalProxies * Number(perProxy)
  const [disks,setDisks] = useState(''), [currentSlots,setCurrentSlots] = useState('')
  const [assumedRate,setAssumedRate] = useState('')
  const measured = [...selected.transports].filter(mode => mode.rate.median !== null && mode.rate.median > 0).sort((a,b) => b.rate.count - a.rate.count)
  const [target,setTarget] = useState<TransportMode>(measured[0]?.mode === 'SAN' ? 'HotAdd' : 'SAN'), [baseline,setBaseline] = useState<TransportMode | ''>('')
  const base = baseline || measured[0]?.mode || 'NBD'
  const unknownDisks = !selected.diskCountComplete || selected.diskCount === null
  const unknownSlots = !selected.slotsComplete || selected.eligibleSlots === null
  const scenario = modelScenario(model, selected.id, { extraSlots:slots, transport:target, baselineTransport:base,
    assumedBytesPerSecond: assumedRate && Number(assumedRate)>0 ? Number(assumedRate)*1_000_000 : undefined,
    assumedDisks:unknownDisks && Number(disks)>0 ? Number(disks) : undefined,
    assumedSlots:unknownSlots && Number(currentSlots)>0 ? Number(currentSlots) : undefined,
  })
  if (tab === 'slots') return <>
    <div className={styles.inputs}>
      <label className={styles.field}>{t('Additional proxies')}<select value={additionalProxies} onChange={e=>setAdditionalProxies(Number(e.target.value))}>{[1,2,3,4,5,6,7,8].map(n=><option key={n} value={n}>{formatNumber(n)}</option>)}</select></label>
      <label className={styles.field}>{t('Assumed slots per proxy')}<input type="number" min="1" step="1" value={perProxy} onChange={e=>setPerProxy(e.target.value)}/></label>
    </div>
    <div className={styles.scenarioMath}>{t('Additional concurrent tasks')} <strong>{Number.isSafeInteger(Number(perProxy)) && Number(perProxy)>0 ? formatNumber(additionalProxies)+' × '+formatNumber(Number(perProxy))+' = +'+formatNumber(slots) : '—'}</strong></div>
    {(unknownDisks || unknownSlots) && <div className={styles.inputs}>
      {unknownDisks && <label className={styles.field}>{t('Assumed virtual disks')}<input type="number" min="1" step="1" placeholder={t('Enter a count')} value={disks} onChange={e=>setDisks(e.target.value)} /></label>}
      {unknownSlots && <label className={styles.field}>{t('Assumed current slots')}<input type="number" min="1" step="1" placeholder={t('Enter a count')} value={currentSlots} onChange={e=>setCurrentSlots(e.target.value)} /></label>}
    </div>}
    {scenario.slots && Number.isSafeInteger(Number(perProxy)) && Number(perProxy)>0 ? <div className={styles.scenarioResult} aria-live="polite">
      <p>{t('Disk processing waves')}</p><strong>{formatNumber(scenario.slots.currentWaves)} <ArrowRight size={20}/> {formatNumber(scenario.slots.proposedWaves)}</strong>
      <span>{t('{disks} disks · {current} to {proposed} eligible slots',{disks:formatNumber(scenario.slots.disks),current:formatNumber(scenario.slots.current),proposed:formatNumber(scenario.slots.proposed)})}</span>
    </div> : <p className={styles.callout}>{t('Enter the disk count and eligible slot budget to calculate processing waves.')}</p>}
    <p className={styles.hint}>{t('A wave assigns one disk to each free task slot. The added proxies must be eligible for this job. The model assumes equal disk durations and sufficient repository capacity.')}</p>
    {!unknownDisks && <p className={styles.hint}>{t('Inventory counts attached virtual disks. Job disk exclusions can reduce actual demand.')}</p>}
  </>
  const baselineRow = measured.find(mode => mode.mode === base)
  const observedTarget = measured.find(mode => mode.mode === target && mode.ratedRuns >= 2 && mode.rateBasis === baselineRow?.rateBasis)
  return <>
    <div className={styles.inputs}>
      <label className={styles.field}>{t('Observed baseline')}<select value={base} onChange={e=>setBaseline(e.target.value as TransportMode)}>
        {(measured.length ? measured.map(mode=>mode.mode) : [base]).map(mode=><option key={mode}>{mode}</option>)}</select></label>
      <label className={styles.field}>{t('Proposed transport')}<select value={target} onChange={e=>{setTarget(e.target.value as TransportMode);setAssumedRate('')}}>{modes.map(mode=><option key={mode}>{mode}</option>)}</select></label>
    </div>
    {!observedTarget && <label className={styles.field}>{t('Assumed target rate (MB/s)')}<input type="number" min="0.01" step="any" value={assumedRate} onChange={e=>setAssumedRate(e.target.value)} placeholder={t('Enter a measured or planned rate')}/></label>}
    {scenario.transport ? <div className={styles.scenarioResult} aria-live="polite"><p>{t('Relative transfer time')}</p><strong>{formatNumber(scenario.transport.relativeTransferTime,{style:'percent',maximumFractionDigits:1})}</strong>
      <span>{rate(scenario.transport.currentRate)} → {rate(scenario.transport.proposedRate)} · {scenario.transport.source === 'assumed' ? t('Assumed target rate') : t('Observed rates')}</span></div>
      : <p className={styles.callout}>{base === target ? t('Choose a different target mode.') : !measured.length ? t('A measured baseline transport rate is needed for this job.') : t('Enter a target rate to compare transfer times.')}</p>}
    <p className={styles.hint}>{t('Compares the transfer phase for equal data volumes. Proxy connectivity, storage layout and the limiting component determine whether a different mode will help.')}</p>
  </>
}
