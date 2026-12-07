'use client'
// Open Backup UI v1.4.0
import Link from 'next/link'
import { useMemo, useState, type CSSProperties } from 'react'
import { ArrowUpRight, ChartBar, ChevronLeft, ChevronRight } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import type { ActualRun, BottleneckStage } from '@/lib/deployment-insights/model'
import { compareStageLoad } from '@/lib/deployment-insights/stage-load'
import { pathStages } from './workload-path'
import shared from './insights.module.css'
import styles from './bottleneck-comparison.module.css'

const pageSize = 5
type Metric = 'load' | 'primary'

export function BottleneckComparison({runs, sourceKey}: {runs: ActualRun[]; sourceKey: string | null}) {
  const { t, formatDate, formatNumber } = useI18n()
  const [metric, setMetric] = useState<Metric>('load')
  const [allSessions, setAllSessions] = useState(false)
  const [page, setPage] = useState(0)
  const summary = useMemo(() => compareStageLoad(runs), [runs])
  const paths = new Set(runs.map(r => r.path))
  const path = paths.size === 1 ? runs[0].path : null
  const labels = path ? pathStages(path, t) : []
  const stageLabel = (stage: BottleneckStage) => labels.find(item => item.stage === stage)?.label ?? t(stage)
  const fmt = (n: number) => formatNumber(n / 100, {style:'percent', maximumFractionDigits:1})
  const measuredOnly = !allSessions && !!summary.measured.length
  const ordered = useMemo(() => [...(measuredOnly ? summary.measured : runs)].sort((a,b) =>
    b.start.localeCompare(a.start) || a.sessionId.localeCompare(b.sessionId)), [measuredOnly, summary.measured, runs])
  const pages = Math.max(1, Math.ceil(ordered.length / pageSize))
  const current = Math.min(page, pages - 1)
  const activeMetric = !summary.measured.length && summary.classified ? 'primary' : metric
  const measuredStages = summary.stages.filter(row => row.measured > 0)
  const bars = activeMetric === 'load' ? measuredStages : summary.stages.filter(row => row.share !== null)
  function setRows(all: boolean) { setAllSessions(all); setPage(0) }
  return <section className={shared.panel+' '+styles.panel} aria-labelledby="deployment-comparison">
    <div className={shared.panelHead}>
      <h2 id="deployment-comparison"><ChartBar size={17}/>{t('Session bottlenecks')}</h2>
      <span className={shared.sub}>{t('{count} sessions',{count:formatNumber(runs.length)})}</span>
    </div>
    {runs.length === 0 ? <p className={shared.empty+' '+shared.body}>{t('No sessions match these filters.')}</p> :
    <div className={styles.grid}>
      <div className={styles.summary}>
        <div className={styles.switcher} role="group" aria-label={t('Session bottlenecks')}>
          <button type="button" aria-pressed={activeMetric === 'load'} disabled={!summary.measured.length && !!summary.classified} onClick={() => setMetric('load')}>{t('Average stage load')}</button>
          <button type="button" aria-pressed={activeMetric === 'primary'} onClick={() => setMetric('primary')}>{t('Primary bottleneck')}</button>
        </div>
        {bars.length ? <ul className={styles.bars}>{bars.map(row => {
          const value = (activeMetric === 'primary' ? row.share : row.mean)!
          const count = activeMetric === 'primary' ? row.primary : row.measured
          return <li key={row.stage}>
            <div><strong>{stageLabel(row.stage)}</strong><small>{t('{count} sessions',{count:formatNumber(count)})}</small><b>{fmt(value)}</b></div>
            <span className={styles.track} aria-hidden="true"><i style={{width:value+'%'}}/></span>
          </li>
        })}</ul> : <p className={shared.empty}>{t('No measurements reported for this selection.')}</p>}
        <p className={shared.hint}>{activeMetric === 'primary'
          ? t('Share of the {count} sessions with a known primary bottleneck.',{count:formatNumber(summary.classified)})
          : t('Stage load averages the measured tasks in each session, then gives each reporting session equal weight.')}</p>
      </div>
      <div className={styles.sessions}>
        <div className={styles.tableHead}><h3>{t('Load by session')}</h3>
          {summary.measured.length > 0 && summary.measured.length < runs.length &&
            <label><input type="checkbox" checked={allSessions} onChange={e=>setRows(e.target.checked)}/>{t('All sessions')}</label>}
        </div>
        <div className={styles.scroll}><table><thead><tr>
          <th scope="col">{t('Job session')}</th>
          {measuredStages.map(row => <th scope="col" key={row.stage}>{stageLabel(row.stage)}</th>)}
          <th scope="col">{t('Primary bottleneck')}</th>
        </tr></thead><tbody>{ordered.slice(current*pageSize, (current+1)*pageSize).map(run =>
          <tr key={run.sessionId}>
            <th scope="row"><Link prefetch={false} href={'/vbr/sessions/'+encodeURIComponent(run.sessionId)+(sourceKey ? '?'+new URLSearchParams({sourceKey}):'')}>
              <strong>{run.jobName}</strong><ArrowUpRight size={13} aria-hidden="true"/>
              <time dateTime={run.start} title={run.start}>{formatDate(run.start,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'})} UTC</time>
            </Link></th>
            {measuredStages.map(({stage}) => {
              const load = run.stageLoad?.[stage]
              return <td key={stage}>{load === undefined ? <span className={styles.missing} title={t('Not reported')}><span aria-hidden="true">—</span><span className="sr-only">{t('Not reported')}</span></span> :
                <span className={styles.heat} style={{'--intensity':(6+load*.39)+'%'} as CSSProperties}>{fmt(load)}</span>}</td>
            })}
            <td>{run.stage ? stageLabel(run.stage) : <span className={styles.missing}>{t('Not reported')}</span>}</td>
          </tr>
        )}</tbody></table></div>
        {pages > 1 && <nav className={styles.pager} aria-label={t('Load by session')}>
          <button type="button" aria-label={t('Previous page')} disabled={!current} onClick={()=>setPage(current-1)}><ChevronLeft size={15}/></button>
          <span>{t('Page {page} of {total}',{page:formatNumber(current+1),total:formatNumber(pages)})}</span>
          <button type="button" aria-label={t('Next page')} disabled={current+1>=pages} onClick={()=>setPage(current+1)}><ChevronRight size={15}/></button>
        </nav>}
      </div>
    </div>}
  </section>
}
