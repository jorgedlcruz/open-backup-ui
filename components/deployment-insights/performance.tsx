'use client'
// Open Backup UI v1.5.0

import { Fragment, useMemo, useState } from 'react'
import Link from 'next/link'
import { Activity, ArrowRight, ArrowUpRight, Cable, Database, HardDrive, Network, Server, Workflow } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import type { DeploymentInsights, DeploymentJobInsight, TransportMode } from '@/lib/deployment-insights/model'
import { deploymentHref } from '@/lib/deployment-insights/bottlenecks'
import type { DeploymentScope } from '@/lib/deployment-insights/scope'
import { pathDescription, pathStages, workloadName } from './workload-path'
import styles from './insights.module.css'

export function useDisplayUnits() {
  const { t, formatNumber } = useI18n()
  const rate = (n: number | null | undefined) => n == null ? '—' : formatNumber(n / 1_000_000, { maximumFractionDigits: n < 10_000_000 ? 1 : 0 }) + ' MB/s'
  const duration = (seconds: number | null) => {
    if (seconds === null) return '—'
    const minutes = Math.round(seconds / 60)
    if (minutes === 0) return t('{count} s', { count: formatNumber(Math.round(seconds)) })
    if (minutes < 60) return t('{count} min', { count: formatNumber(minutes) })
    return t('{hours} h {minutes} min', { hours: formatNumber(Math.floor(minutes / 60)), minutes: formatNumber(minutes % 60) })
  }
  return { rate, duration }
}

const icons = {Source:HardDrive, Proxy:Server, Network, Target:Database}
type PathScope = DeploymentInsights['paths'][number] | DeploymentJobInsight

export function BottleneckPath({ model,scope,filters,sourceKey }: { model:DeploymentInsights; scope?:PathScope; filters:DeploymentScope; sourceKey?:string|null }) {
  const { t, formatNumber } = useI18n()
  const {bottlenecks:data, stageBusy:busy} = scope ?? model
  const path = scope?.path ?? filters.workload
  const chain = path ? pathStages(path,t) : data.filter(s=>s.runs || busy.some(b=>b.stage===s.stage && b.busy.count)).map(s=>({stage:s.stage,label:t(s.stage)}))
  const linkScope = {workload:filters.workload,job:filters.job,days:filters.days===7 ? null : String(filters.days),source:sourceKey}
  const peak = Math.max(0, ...data.map(entry => entry.runs))
  const reported = data.reduce((sum, entry) => sum + entry.runs, 0)
  const extra = data.filter(entry=>entry.runs>0 && !chain.some(node=>node.stage===entry.stage))
  return <section className={`${styles.panel} ${styles.performancePanel}`} aria-labelledby="deployment-path">
    <div className={styles.panelHead}><h2 id="deployment-path"><Workflow size={17} />{path ? t('Backup data path') : t('Primary bottleneck')}</h2><span className={styles.sub}>{path ? workloadName(path,t) : t('All workloads')}</span></div>
    <div className={styles.body}>
      {path && <p className={styles.caption}>{pathDescription(path,t)}</p>}
      <div className={styles.path} style={{gridTemplateColumns:chain.map(()=> 'minmax(0,1fr)').join(path ? ' auto ' : ' ')}}>
        {chain.map(({stage,label}, index) => {
          const Icon=icons[stage]
          const count = data.find(entry => entry.stage === stage)?.runs ?? 0
          const medianBusy = busy.find(entry => entry.stage === stage)?.busy.median
          const content = <>
            <span className={styles.stageIcon}><Icon size={20} aria-hidden="true" /></span>
            <span>{label}</span><strong>{reported ? formatNumber(count) : '—'}</strong>
            {medianBusy != null && <small>{t('{percent} median busy',{percent:formatNumber(medianBusy/100,{style:'percent',maximumFractionDigits:0})})}</small>}
          </>
          return <Fragment key={stage}>{path && index > 0 && <ArrowRight aria-hidden="true" className={styles.connector} size={15} />}
            {count > 0 ? <Link className={styles.stage} data-peak={count === peak}
              href={deploymentHref({...linkScope,stage})}
              aria-label={t('View {count} sessions with {stage} as the primary bottleneck',{count:formatNumber(count),stage:label})}>
              {content}
            </Link> : <div className={styles.stage}>{content}</div>}
          </Fragment>
        })}
      </div>
      <p className={styles.hint}>{reported ? t('Runs reporting each stage as the primary bottleneck.') : t('No primary bottleneck reported for these runs.')}</p>
      {extra.map(entry=><p className={styles.hint} key={entry.stage}><Link className={styles.textLink} href={deploymentHref({...linkScope,stage:entry.stage})}>
        {t('VBR also reported {stage} in {count} runs.',{stage:t(entry.stage),count:formatNumber(entry.runs)})}<ArrowUpRight size={12} aria-hidden="true"/>
      </Link></p>)}
      {(scope?.sampledTasks ?? model.jobs.reduce((n,j)=>n+j.sampledTasks,0))>0 && <dl className={styles.waitList}>
          {(chain.some(node=>node.stage==='Proxy') || model.totals.proxyWaitTasks>0) && <div><dt>{t('Proxy waits')}</dt><dd>{formatNumber(model.totals.proxyWaitTasks)}</dd></div>}
          <div><dt>{t('Other infrastructure waits')}</dt><dd>{formatNumber(model.totals.infrastructureWaitTasks)}</dd></div>
      </dl>}
    </div>
  </section>
}

const DAY = 86_400_000
function dailyRates(jobs: DeploymentJobInsight[], from: string, through: string) {
  const first = Math.floor(Date.parse(from) / DAY) * DAY
  const count = Math.max(0, Math.min(8, Math.ceil((Date.parse(through) - first) / DAY)))
  const days = Array.from({length: count}, (_, i) => ({ at: first + i * DAY, samples: [] as number[] }))
  for (const job of jobs) for (const point of job.speedSeries) {
    const day = days[Math.floor((Date.parse(point.at) - first) / DAY)]
    if (day && Number.isFinite(point.bytesPerSecond)) day.samples.push(point.bytesPerSecond)
  }
  return days.map(day => {
    const sorted = day.samples.sort((a,b) => a-b), middle = Math.floor(sorted.length / 2)
    return { at: day.at, count: sorted.length, median: sorted.length ? (sorted[middle] + sorted[Math.floor((sorted.length - 1)/2)]) / 2 : null }
  })
}

export function ProcessingSpeed({ model, scope }: { model: DeploymentInsights; scope?:PathScope }) {
  const { t, formatDate, formatNumber } = useI18n(), { rate } = useDisplayUnits()
  const [focus, setFocus] = useState<number | null>(null)
  const {rate:stats,rateBasis} = scope ?? model.totals
  const days = useMemo(() => dailyRates(model.jobs.filter(entry=>entry.rateBasis===rateBasis),model.from, model.asOf), [model,rateBasis])
  const transports = model.transports
  const max = Math.max(1,...days.map(day => day.median ?? 0)), day = days.find(day => day.at === focus)
  const shortDate = (at: number) => formatDate(at, { month:'short', day:'numeric', timeZone:'UTC' })
  return <section className={styles.panel} aria-labelledby="deployment-speeds">
    <div className={styles.panelHead}><h2 id="deployment-speeds"><Activity size={17} />{t('Processing speed')}</h2>
      <span className={styles.sub}>{scope ? workloadName(scope.path,t) : t('All workloads')}</span></div>
    <div className={styles.body}>
      {stats.count>0 ? <>
      <div className={styles.rateHead}><strong>{rate(stats.median)}</strong><span>{rateBasis === 'effective' ? t('Processed bytes / elapsed run time') : t('Median per run')} · {t('{count} rate samples',{count:formatNumber(stats.count)})}</span></div>
      <div className={styles.bars} role="group" aria-label={t('Daily median processing speed')}>
        {days.map(d => {
          const title = `${shortDate(d.at)} · ${rate(d.median)} · ${t('{count} rate samples',{count:formatNumber(d.count)})}`
          return <button type="button" key={d.at} title={title} aria-label={title} aria-pressed={d.at === focus}
            onClick={() => setFocus(d.at)} onFocus={() => setFocus(d.at)} onMouseEnter={() => setFocus(d.at)}>
            <span className={styles.riser}>{d.median !== null ? <i style={{height: Math.max(2,d.median / max * 100) + '%'}} /> : <small>—</small>}</span>
            <span className={styles.barDate}>{formatDate(d.at, {day:'numeric',timeZone:'UTC'})}</span>
          </button>
        })}
      </div>
      <div className={styles.chartCaption} aria-live="polite">{day ? shortDate(day.at) + ' · ' + rate(day.median) + ' · ' + t('{count} rate samples',{count:formatNumber(day.count)}) : t('Daily median · UTC')}</div>
      </> : <p className={styles.empty}>{t('No processing rate reported for these runs.')}</p>}
      {scope?.path==='vmware' && <>
      <div className={styles.transportHead}><Cable size={14} /><strong>{t('Observed transport')}</strong></div>
      <div className={styles.transportTable}><span>{t('Mode')}</span><span>{t('Tasks')}</span><span>{t('Median rate')}</span>
        {(['SAN','HotAdd','NBD'] as TransportMode[]).map(mode => {
          const row = transports.find(item => item.mode === mode)
          const sampled = scope.sampledTasks
          return <Fragment key={mode}><strong>{mode}</strong><strong>{sampled ? formatNumber(row?.tasks ?? 0) : '—'}</strong><strong>{rate(row?.rate.median)}</strong></Fragment>
        })}
      </div>
      <p className={styles.hint}>{t('Transport comes from workload logs. A rate is shown only when it can be tied to a transport mode.')}</p>
      </>}
    </div>
  </section>
}
