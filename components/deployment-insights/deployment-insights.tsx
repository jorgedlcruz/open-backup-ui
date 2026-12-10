'use client'
// Open Backup UI v1.5.0

import { useState } from 'react'
import Link from 'next/link'
import { ArrowRight, ArrowUpRight, BriefcaseBusiness, CalendarClock, CircleGauge, Clock3, HardDrive, Layers3, RefreshCw, Server, Timer, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { LensSwitcher } from '@/components/lens/lens-switcher'
import { deploymentLensPreview } from '@/lib/lens/previews'
import { useI18n } from '@/components/providers/i18n-provider'
import type { DeploymentInsights as Model, DeploymentJobInsight, Recommendation } from '@/lib/deployment-insights/model'
import { deploymentScope } from '@/lib/deployment-insights/scope'
import { deploymentPaths } from '@/lib/deployment-insights/workload-path'
import { useDeploymentEvidence } from './use-deployment-evidence'
import { DeploymentCalendars } from './job-timeline'
import { BottleneckPath, ProcessingSpeed, useDisplayUnits } from './performance'
import { BottleneckComparison } from './bottleneck-comparison'
import { Scenario } from './scenario'
import { usePulseQuery } from '@/components/overview/pulse-query'
import { deploymentLensUrl } from '@/lib/deployment-insights/bottlenecks'
import { sourceAdvice, workloadName } from './workload-path'
import ops from '@/components/operations/operations.module.css'
import styles from './insights.module.css'

export function DeploymentInsights() {
  const { t, formatDate, formatNumber } = useI18n()
  const {query,update} = usePulseQuery()
  const scope = deploymentScope(query)
  const {model:current,selectionJobs:catalog,sourceKey,error,reading,reload} = useDeploymentEvidence(scope)
  const requestedSource = query.get('source')
  const sourceChanged = Boolean(current && requestedSource && requestedSource!==sourceKey)
  const model = sourceChanged ? null : current
  const setJobId = (id:string) => update({job:id || null,source:sourceKey})
  const job = model?.jobs.find(item => item.id === scope.job)
  const pathOptions = deploymentPaths.filter(path=>catalog.some(item=>item.path===path))
  const activePath = model?.paths.find(value=>value.path===(job?.path ?? scope.workload))
  const performance = job ?? activePath
  const viewJobs = model?.jobs ?? []
  const scopeKey = JSON.stringify([sourceKey,scope.days,scope.workload,scope.job])
  const hasVmware = viewJobs.some(item=>item.path==='vmware')
  const timeLabel = scope.days===1 ? t('24 hours') : t('{count} days',{count:formatNumber(scope.days)})
  return <div className={`${ops.console} ${styles.dashboard}`}>
    <header className={ops.header}><div><h1>{t('Deployment insights')}</h1><p>{t('Find schedule conflicts and see where backup time is spent.')}</p></div>
      <div className={ops.headerActions}><div className={ops.headerControls}><LensSwitcher view="deployment" snapshot={null} deployment={model ? deploymentLensPreview(model) : null} loading={reading} stale={!!error || sourceChanged} />
        <Button size="sm" variant="outline" disabled={reading} onClick={reload}><RefreshCw size={14} className={reading ? 'animate-spin' : ''} />{t('Refresh')}</Button></div>
        {model && <span className={ops.source}>{model.sourceName} · {t('Updated {time}', {time:formatDate(model.asOf,{dateStyle:'medium',timeStyle:'short'})})}</span>}
      </div>
    </header>
    {sourceChanged && <div className={ops.notice} role="alert"><TriangleAlert size={17}/><div>{t('The connected VBR source changed. Reopen this workflow.')}</div><Link href={deploymentLensUrl}>{t('Deployment insights')}</Link></div>}
    {error && <div className={ops.notice} role="alert"><TriangleAlert size={17}/><div><strong>{model ? t('Previous snapshot · refresh failed') : t('Unable to read deployment evidence.')}</strong><p>{error}</p></div></div>}
    {!sourceChanged && <div className={styles.toolbar} role="group" aria-label={t('Filters')}>
        <label className={styles.jobSelect}>{t('Workload type')}<select value={scope.workload ?? ''} onChange={e=>update({workload:e.target.value || null,job:null,source:sourceKey})}>
          <option value="">{t('All')}</option>{deploymentPaths.filter(path=>pathOptions.includes(path) || path===scope.workload).map(path=><option key={path} value={path}>{workloadName(path,t)}</option>)}
        </select></label>
        <label className={styles.jobSelect}>{t('Job')}<select value={scope.job ?? ''} onChange={e=>setJobId(e.target.value)}>
          <option value="">{t('All jobs')}</option>{scope.job && !catalog.some(item=>item.id===scope.job) && <option value={scope.job}>{scope.job}</option>}
          {pathOptions.filter(path=>!scope.workload || scope.workload===path).map(path=><optgroup key={path} label={workloadName(path,t)}>{catalog.filter(item=>item.path===path).map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>)}
        </select></label>
        <label className={styles.jobSelect}>{t('Time window')}<select value={scope.days} onChange={e=>update({days:e.target.value==='7'?null:e.target.value,source:sourceKey})}>
          <option value={1}>{t('24 hours')}</option><option value={3}>{t('{count} days',{count:formatNumber(3)})}</option><option value={7}>{t('7 days')}</option>
        </select></label>
        {job && <Link className={styles.textLink} href={'/vbr/jobs/'+encodeURIComponent(job.id)}>{t('View job')} <ArrowUpRight size={13}/></Link>}
        {model && <span className={styles.period}><CalendarClock size={15} />{formatDate(model.from,{month:'short',day:'numeric',timeZone:'UTC'})} – {formatDate(model.asOf,{month:'short',day:'numeric',timeZone:'UTC'})} UTC</span>}
      </div>}
    {!model ? reading ? <div className={ops.empty}><DataLoading status={t('Loading schedules and backup sessions…')}/></div> : null : !model.jobs.length ? <p className={ops.empty}>{t('No matching records')}</p> : <>
      <Metrics model={model} job={job} timeLabel={timeLabel} hasVmware={hasVmware}/>
      {job && (job.path==='vmware' || job.path==='hyperv') && <div className={styles.jobFacts}><strong>{workloadName(job.path,t)}</strong>
        <span>{t('VMs in job scope')} <b>{!job.vmCountComplete && !job.vmCount ? '—' : formatNumber(job.vmCount)+(job.vmCountComplete?'':'+')}</b></span>
        <span>{t('Virtual disks')} <b>{job.diskCount===null ? '—' : formatNumber(job.diskCount)+(job.diskCountComplete?'':'+')}</b></span>
        {job.path==='vmware' && <span>{t('Eligible slots')} <b>{job.eligibleSlots===null ? '—' : formatNumber(job.eligibleSlots)+(job.slotsComplete?'':'+')}</b></span>}
      </div>}
      <DeploymentCalendars key={scopeKey} model={model} jobId={job?.id ?? ''} projectedJobs={viewJobs.filter(item=>item.scheduleProjected).length}
        enabledJobs={viewJobs.filter(item=>item.scheduled).length} />
      <div className={styles.cards}>
        <Recommendations key={scopeKey} model={model} job={job} onSelect={setJobId}/>
        <BottleneckPath model={model} scope={performance} filters={scope} sourceKey={sourceKey}/>
        <ProcessingSpeed model={model} scope={performance}/>
        <BottleneckComparison key={'bottleneck-'+scopeKey} runs={model.calendar.actual} sourceKey={sourceKey}/>
        {hasVmware && <><ProxyCapacity model={model}/><Scenario key={'scenario-'+scopeKey} model={model} job={job}/></>}
      </div>
    </>}
  </div>
}

function Metrics({model,job,timeLabel,hasVmware}:{model:Model;job?:DeploymentJobInsight;timeLabel:string;hasVmware:boolean}) {
  const {t,formatNumber} = useI18n()
  const {rate,duration} = useDisplayUnits(), {totals} = model
  const amount = (n:number|null,known:boolean) => n === null || (!known && n === 0) ? '—' : formatNumber(n) + (known ? '' : '+')
  const metrics = job ? [
    {label:t('Workload type'),value:workloadName(job.path,t),hint:'',icon:Layers3},
    {label:t('Job runs'),value:formatNumber(job.runs),hint:timeLabel,icon:CalendarClock},
    {label:t('Median duration'),value:duration(job.durations.median),hint:t('{count} completed runs',{count:formatNumber(job.durations.count)}),icon:Timer},
    {label:t('Median processing speed'),value:rate(job.rate.median),hint:t('{count} rate samples',{count:formatNumber(job.rate.count)}),icon:CircleGauge},
  ] : [
    hasVmware || model.paths.some(p=>p.path==='hyperv')
      ? {label:t('VMs in job scope'),value:amount(totals.vms,totals.vmCountComplete),hint:totals.disks===null ? t('Virtual disk inventory unavailable') : t('{count} virtual disks identified',{count:amount(totals.disks,totals.diskCountComplete)}),icon:Layers3}
      : {label:t('Job runs'),value:formatNumber(totals.runs),hint:timeLabel,icon:CalendarClock},
    hasVmware
      ? {label:t('Online proxy slots'),value:amount(totals.slots,totals.slotsComplete),hint:[t('VMware vSphere'),t('{count} online proxies',{count:formatNumber(totals.onlineProxies)})].join(' · '),icon:Server}
      : {label:t('Median processing speed'),value:rate(totals.rate.median),hint:t('{count} rate samples',{count:formatNumber(totals.rate.count)}),icon:CircleGauge},
    {label:t('Peak concurrent jobs'),value:totals.runs ? formatNumber(totals.peakConcurrentJobs) : '—',hint:t('{count} job runs in the window',{count:formatNumber(totals.runs)}),icon:Timer},
    {label:t('Jobs'),value:formatNumber(totals.jobs),hint:t('Configured jobs'),icon:BriefcaseBusiness},
  ]
  return <div className={styles.metrics}>{metrics.map(({label,value,hint,icon:Icon})=><div key={label} className={`${ops.metric} ${styles.metric}`}>
    <div className={ops.metricLabel}>{label}<Icon size={17}/></div><strong>{value}</strong>{hint && <p>{hint}</p>}
  </div>)}</div>
}

function Recommendations({model,job,onSelect}:{model:Model;job?:DeploymentJobInsight;onSelect:(id:string)=>void}) {
  const {t,formatNumber} = useI18n()
  const [limit,setLimit] = useState(3)
  const recs = model.recommendations.filter(rec=>!job || rec.jobId===job.id)
  function suggestion(rec:Recommendation) {
    const clock = (minutes:number|undefined) => minutes===undefined ? '—' : String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0')
    switch (rec.kind) {
      case 'reschedule': return {title:t('Move the start time'), text:t('{before} → {after} UTC. Modeled overlap falls from {old} to {next} minutes per run.',{
        before:clock(rec.currentUtcMinute),after:clock(rec.suggestedUtcMinute),old:formatNumber(rec.overlapBeforeMinutes ?? 0,{maximumFractionDigits:0}),next:formatNumber(rec.overlapAfterMinutes ?? 0,{maximumFractionDigits:0})})}
      case 'proxy': {
        if (rec.path==='file' || rec.path==='objectStorage') return {title:t('Inspect the general-purpose proxy'),text:t('Check concurrent scans on the assigned proxy and its connection to the metadata cache.')}
        if (rec.path==='entraTenant' || rec.path==='entraLogs') return {title:t('Inspect backup server processing'),text:t('Review CPU and concurrent Entra ID jobs on the backup server during these sessions.')}
        if (rec.path==='hyperv') return {title:t('Inspect Hyper-V processing'),text:t('Check the on-host or off-host proxy used by the affected run.')}
        if (rec.path!=='vmware') return {title:t('Inspect the reported bottleneck'),text:t('Open a session to identify the processing component and check its load.')}
        if (rec.capacity) return {title:t('Review proxy capacity'),text:t('With {disks} disks, {slots} additional eligible slots would reduce the model from {before} to {after} disk waves. Validate proxy and repository capacity.',{
          disks:formatNumber(rec.capacity.disks),slots:formatNumber(rec.capacity.additionalSlots),before:formatNumber(rec.capacity.fromWaves),after:formatNumber(rec.capacity.toWaves),
        })}
        if (rec.basis==='queue') return {title:t('Review proxy capacity'),text:rec.samples>=2
          ? t('Workloads repeatedly waited for a proxy. Compare the eligible slot budget with the disk demand during these runs.')
          : t('Proxy-specific evidence points to competition for processing resources. Check eligible task slots and concurrent jobs.')}
        return {title:t('Inspect proxy processing'),text:t('Proxy processing limited these runs. Check CPU, compression and transport throughput during the backup.')}
      }
      case 'infrastructure': return {title:t('Trace the infrastructure wait'),text:t('Check the components used by this workload at the recorded wait time.')}
      case 'source': return {title:t('Inspect source reads'),text:sourceAdvice(rec.path,t)}
      case 'network': return {title:t('Inspect the data path'),text:t('Check throughput between the source, processing component and destination for the affected run.')}
      case 'target': return {title:t('Inspect the target repository'),text:t('Target writes limited these runs. Compare repository latency and overlapping maintenance.')}
    }
  }
  return <section className={`${styles.panel} ${styles.recommendations}`} aria-labelledby="deployment-recommendations">
    <div className={styles.panelHead}><h2 id="deployment-recommendations"><CalendarClock size={17}/>{t('Recommendations')}</h2><span className={styles.sub}>{formatNumber(recs.length)}</span></div>
    {!recs.length ? <div className={styles.body}><p className={styles.empty}>{model.coverage.hasMore ? t('Collecting workload evidence for recommendations…') : t('No actionable pattern found in the inspected evidence.')}</p></div>
      : <ul className={styles.recList}>{recs.slice(0,limit).map((rec,i)=>{
        const {title,text} = suggestion(rec)
        return <li key={rec.jobId+rec.kind+i}><div className={styles.recIcon}>{rec.kind==='reschedule' ? <Clock3 size={15}/> : rec.kind==='target' ? <HardDrive size={15}/> : <Server size={15}/>}</div>
          <div><h3>{title}</h3><Link className={styles.jobLink} href={'/vbr/jobs/'+encodeURIComponent(rec.jobId)}>{rec.jobName} <ArrowUpRight size={12}/></Link><p>{text}</p>
            <div className={styles.recLinks}><span>{workloadName(rec.path,t)} · {t('{count} samples',{count:formatNumber(rec.samples)})}</span>{rec.sessionId && <Link href={'/vbr/sessions/'+encodeURIComponent(rec.sessionId)}>{t('View session')} <ArrowUpRight size={12}/></Link>}
              {!job && <button onClick={()=>onSelect(rec.jobId)}>{t('Focus job')} <ArrowRight size={12}/></button>}</div>
          </div></li>
      })}</ul>}
    {recs.length>limit && <button className={styles.more} onClick={()=>setLimit(n=>n+3)}>{t('Show more')}</button>}
  </section>
}

function ProxyCapacity({model}:{model:Model}) {
  const {t,formatNumber} = useI18n()
  const [all,setAll] = useState(false)
  const proxies = model.proxies.filter(proxy=>model.proxyActivity.some(entry=>entry.id===proxy.id))
  return <section className={`${styles.panel} ${styles.performancePanel}`} aria-labelledby="deployment-proxies"><div className={styles.panelHead}><h2 id="deployment-proxies"><Server size={17}/>{t('Proxy capacity')}</h2><span className={styles.sub}>{t('VMware vSphere')}</span></div>
    <div className={styles.body}><p className={styles.caption}>{t('Peak concurrent disks observed in sampled workload logs, alongside the configured task limit.')}</p>
      {!proxies.length ? <p className={styles.empty}>{t('No proxy inventory returned.')}</p> :
        <ul className={styles.proxies}>{(all ? proxies : proxies.slice(0,5)).map(proxy=>{
          const activity = model.proxyActivity.find(item => item.id === proxy.id)
          const limit = proxy.maxTasks, peak = activity?.peakObservedSlots
          return <li key={proxy.id}><div><strong>{proxy.name}</strong><span>{proxy.disabled ? t('Disabled') : proxy.online===true ? t('Online') : proxy.online===false ? t('Offline') : t('Status unknown')}{proxy.configuredTransport ? ' · '+proxy.configuredTransport : ''}</span></div>
            <div className={styles.slotUse}><strong>{peak == null ? '—' : formatNumber(peak)} / {limit == null ? '—' : formatNumber(limit)}</strong>
              <span className={styles.meter} data-unknown={peak == null || !limit}>{peak != null && limit != null && limit>0 && <i style={{width:Math.min(100,100*peak/limit)+'%'}}/>}</span></div></li>
        })}</ul>}
      {proxies.length>5 && <button className={styles.more} onClick={()=>setAll(value=>!value)}>{all ? t('Show less') : t('Show more')}</button>}
    </div>
  </section>
}
