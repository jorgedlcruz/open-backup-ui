'use client'
// Open Backup UI v1.4.0

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, ChartGantt, ChevronLeft, ChevronRight } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import type { DeploymentInsights } from '@/lib/deployment-insights/model'
import {
  TIMELINE_DAY, timelineBounds, timelineRows, type TimelineLane, type TimelinePosition, type TimelineRow,
} from '@/lib/deployment-insights/timeline'
import { ScheduleCalendar } from './schedule-calendar'
import { useDisplayUnits } from './performance'
import styles from './insights.module.css'
import view from './timeline.module.css'

const JOBS_PER_PAGE = 5
const RUNS_PER_PAGE = 4

export function DeploymentCalendars({ model, jobId, projectedJobs, enabledJobs }: {
  model: DeploymentInsights; jobId: string; projectedJobs: number; enabledJobs: number
}) {
  const [position, setPosition] = useState<TimelinePosition | null>(null)
  return <div className={view.pair}>
    <ScheduleCalendar model={model} calendar={model.calendar} from={model.from} through={model.asOf} jobId={jobId}
      projectedJobs={projectedJobs} enabledJobs={enabledJobs} onWindowSelect={start => setPosition({ start, scale: 'window' })} />
    <JobTimeline model={model} jobId={jobId} position={position} navigate={setPosition} />
  </div>
}

function JobTimeline({ model, jobId, position, navigate }: {
  model: DeploymentInsights; jobId: string; position: TimelinePosition | null; navigate: (next: TimelinePosition) => void
}) {
  const { t, formatDate, formatNumber } = useI18n()
  const { duration } = useDisplayUnits()
  const from = Date.parse(model.from), through = Date.parse(model.asOf)
  const { start, span, scale, first, last } = timelineBounds(from, through, position)
  const dayStart = Math.floor(start / TIMELINE_DAY) * TIMELINE_DAY
  const days = []
  for (let date = Math.floor(from / TIMELINE_DAY) * TIMELINE_DAY; date < through; date += TIMELINE_DAY) days.push(date)
  const rows = useMemo(() => timelineRows(model.calendar, start, span, from, through, jobId), [model.calendar, start, span, from, through, jobId])
  const scope = JSON.stringify([start, scale, jobId])
  const [jobPage, setJobPage] = useState({ scope: '', index: 0 })
  const [picked, setPicked] = useState<{ scope: string; id: string; lane: TimelineLane; index: number } | null>(null)
  const selection = picked?.scope === scope ? picked : null
  const lastJobPage = Math.max(0, Math.ceil(rows.length / JOBS_PER_PAGE) - 1)
  const visiblePage = jobPage.scope === scope ? Math.min(jobPage.index, lastJobPage) : 0
  const pageRows = rows.slice(visiblePage * JOBS_PER_PAGE, (visiblePage + 1) * JOBS_PER_PAGE)
  const row = pageRows.find(item => item.id === selection?.id) ?? pageRows[0]
  const lane = row && selection?.id === row.id && row[selection.lane].length ? selection.lane : row?.actual.length ? 'actual' : 'scheduled'
  const records = row?.[lane] ?? []
  const lastDetailPage = Math.max(0, Math.ceil(records.length / RUNS_PER_PAGE) - 1)
  const detailPage = row?.id === selection?.id ? Math.min(Math.floor((selection?.index ?? 0)/RUNS_PER_PAGE), lastDetailPage) : 0
  const clock = (time: number) => formatDate(time, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })
  const dayLabel = (time: number) => formatDate(time, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
  const stamp = (time: number) => Math.floor(time / TIMELINE_DAY) * TIMELINE_DAY === dayStart ? clock(time) : dayLabel(time) + ' ' + clock(time)
  const axis = (time: number, tick: number) => {
    if (scale === 'day') return String(tick * 6).padStart(2, '0')
    return formatDate(time, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })
  }
  const unavailableStart = Math.max(0, 100 * (from - start) / span)
  const unavailableEnd = Math.max(0, 100 * (start + span - through) / span)

  function choose(item: TimelineRow, track: TimelineLane, index: number) {
    setPicked({ scope, id: item.id, lane: track, index })
  }
  function track(item: TimelineRow, kind: TimelineLane) {
    const marks = item[kind]
    const label = kind === 'scheduled' ? t('Scheduled starts for {job}', { job: item.name }) : t('Actual runs for {job}', { job: item.name })
    return <button type="button" className={view.track} data-lane={kind} disabled={!marks.length} aria-label={label}
      aria-pressed={row?.id === item.id && kind === lane} onClick={event => {
        const index = event.target instanceof HTMLElement ? Number(event.target.dataset.index) : NaN
        choose(item, kind, Number.isInteger(index) ? index : 0)
      }}>
      {marks.map((mark, index) => <span key={mark.run.sessionId ?? mark.start} data-index={index} className={view.mark} data-point={mark.end === null}
        style={{ left: 'min('+mark.left+'%, calc(100% - 3px))', width: mark.width+'%' }}
        title={kind === 'scheduled' ? t('Scheduled start') + ' · ' + stamp(mark.start) + ' UTC'
          : [stamp(mark.start) + (mark.end === null ? '' : ' – ' + stamp(mark.end)), 'UTC', mark.end === null ? t('End time unavailable') : duration((mark.end-mark.start)/1000), mark.run.result && t(mark.run.result)].filter(Boolean).join(' · ')} />)}
    </button>
  }

  return <section className={styles.panel} aria-labelledby="deployment-timeline">
    <div className={styles.panelHead}><h2 id="deployment-timeline"><ChartGantt size={17}/>{t('Job timeline')}</h2>
      <div className={styles.segmented} role="group" aria-label={t('Timeline scale')}>
        <button aria-pressed={scale === 'day'} onClick={() => navigate({ start, scale: 'day' })}>{t('Day')}</button>
        <button aria-pressed={scale === 'window'} onClick={() => navigate({ start, scale: 'window' })}>{t('2 hours')}</button>
      </div>
    </div>
    <div className={view.main}>
      <p className={styles.caption}>{t('Scheduled starts follow the current job configuration. Bars show the recorded run duration.')}</p>
      <div className={view.period}>
        <button aria-label={t('Previous period')} disabled={start <= first} onClick={() => navigate({ start: start - span, scale })}><ChevronLeft size={15}/></button>
        <select aria-label={t('Timeline date')} value={dayStart} onChange={event => navigate({ start: Number(event.target.value) + start - dayStart, scale })}>
          {days.map(day => <option key={day} value={day}>{dayLabel(day)}</option>)}
        </select>
        <button aria-label={t('Next period')} disabled={start >= last} onClick={() => navigate({ start: start + span, scale })}><ChevronRight size={15}/></button>
        <span>UTC</span>
      </div>
      <div className={view.legend}><span><i className={view.targetKey}/>{t('Scheduled start')}</span><span><i className={view.actualKey}/>{t('Actual duration')}</span>
        {pageRows.some(item => item.actual.some(mark => mark.end === null)) && <span><i className={view.noEndKey}/>{t('End time unavailable')}</span>}
      </div>
      {rows.length === 0 ? <p className={styles.empty}>{model.coverage.hasMore && !model.coverage.sessionsComplete
        ? t('Loading schedules and backup sessions…') : t('No scheduled starts or runs in this window.')}</p> : <>
        <div className={view.plot}>
          <div className={view.plotHead}><span>{t('Job')}</span><div className={view.axis}>
            {[0,1,2,3,4].map(tick => <span key={tick}>{axis(start + tick * span / 4, tick)}</span>)}
          </div></div>
          {pageRows.map(item => <div className={view.row} key={item.id} data-active={row?.id === item.id}>
            <Link className={view.name} title={item.name} href={'/vbr/jobs/'+encodeURIComponent(item.id)} prefetch={false}>{item.name}</Link>
            <div className={view.bands}>
              {unavailableStart > 0 && <i className={view.outside} style={{ left: 0, width: unavailableStart+'%' }}/>}
              {unavailableEnd > 0 && <i className={view.outside} style={{ right: 0, width: unavailableEnd+'%' }}/>}
              {track(item,'scheduled')}{track(item,'actual')}
            </div>
          </div>)}
        </div>
        {lastJobPage > 0 && <div className={styles.pager}>
          <button aria-label={t('Previous jobs')} disabled={!visiblePage} onClick={() => setJobPage({ scope, index: visiblePage-1 })}><ChevronLeft size={14}/></button>
          <span>{t('Page {page} of {total}',{ page: formatNumber(visiblePage+1), total: formatNumber(lastJobPage+1) })}</span>
          <button aria-label={t('Next jobs')} disabled={visiblePage >= lastJobPage} onClick={() => setJobPage({ scope, index: visiblePage+1 })}><ChevronRight size={14}/></button>
        </div>}
      </>}
    </div>
    {row && <div className={styles.window}>
      <div className={styles.windowHead}><strong>{row.name}</strong><span>{lane === 'actual' ? t('Actual runs') : t('Scheduled starts')} · {formatNumber(records.length)}</span></div>
      <ul className={view.details}>{records.slice(detailPage*RUNS_PER_PAGE,(detailPage+1)*RUNS_PER_PAGE).map((mark, index) => <li key={mark.run.sessionId ?? mark.start}
        data-picked={selection?.id === row.id && selection.lane === lane && selection.index === detailPage * RUNS_PER_PAGE + index}>
        <div><strong>{stamp(mark.start)}{mark.end !== null && <> – {stamp(mark.end)}</>}</strong>
          <span>{lane === 'scheduled' ? t('Scheduled start') : [mark.end === null ? t('End time unavailable') : duration((mark.end-mark.start)/1000), mark.run.result && t(mark.run.result)].filter(Boolean).join(' · ')}</span></div>
        <Link prefetch={false} href={mark.run.sessionId ? '/vbr/sessions/'+encodeURIComponent(mark.run.sessionId) : '/vbr/jobs/'+encodeURIComponent(mark.run.jobId)}>
          {mark.run.sessionId ? t('View session') : t('View job')} <ArrowUpRight size={12}/>
        </Link>
      </li>)}</ul>
      {lastDetailPage > 0 && <div className={styles.pager}>
        <button aria-label={t('Previous')} disabled={!detailPage} onClick={() => choose(row, lane, (detailPage-1)*RUNS_PER_PAGE)}><ChevronLeft size={14}/></button>
        <span>{t('Page {page} of {total}', { page: formatNumber(detailPage+1), total: formatNumber(lastDetailPage+1) })}</span>
        <button aria-label={t('Next')} disabled={detailPage >= lastDetailPage} onClick={() => choose(row, lane, (detailPage+1)*RUNS_PER_PAGE)}><ChevronRight size={14}/></button>
      </div>}
    </div>}
  </section>
}
