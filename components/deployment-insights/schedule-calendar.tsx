'use client'
// Open Backup UI v1.5.0

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Clock3 } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { proxyWindowActivity, type CalendarRun, type DeploymentInsights } from '@/lib/deployment-insights/model'
import styles from './insights.module.css'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const BUCKET = 2 * HOUR
const PAGE_SIZE = 5

function makeCalendar(from: string, through: string, entries: CalendarRun[]) {
  const fromMs = Date.parse(from), endMs = Date.parse(through)
  if (!Number.isFinite(fromMs) || !Number.isFinite(endMs)) return []
  const first = Math.floor(fromMs / DAY) * DAY
  const days = Array.from({ length: Math.min(8, Math.max(0, Math.ceil((endMs - first) / DAY))) }, (_, day) => {
    const date = first + day * DAY
    return { date, slots: Array.from({ length: 12 }, (_, hour) => {
      const start = date + hour * BUCKET
      return { start, visible: start + BUCKET > fromMs && start < endMs, entries: [] as CalendarRun[] }
    }) }
  })
  for (const entry of entries) {
    const start = Date.parse(entry.start)
    // An actual run without a reported end has no measured duration.
    const until = entry.end ? Math.max(Date.parse(entry.end), start + 1) : start + 1
    if (!Number.isFinite(start) || !Number.isFinite(until)) continue
    const firstSlot = Math.max(0, Math.floor((start - first) / BUCKET))
    const lastSlot = Math.min(days.length * 12 - 1, Math.ceil((until - first) / BUCKET) - 1)
    for (let index = firstSlot; index <= lastSlot; index++) {
      const cell = days[Math.floor(index / 12)].slots[index % 12]
      if (cell.visible) cell.entries.push(entry)
    }
  }
  return days
}

export function ScheduleCalendar({ model, calendar, from, through, jobId, projectedJobs, enabledJobs, onWindowSelect }: {
  model:DeploymentInsights
  calendar: { scheduled: CalendarRun[]; actual: CalendarRun[] }; from: string; through: string
  jobId: string; projectedJobs: number; enabledJobs: number; onWindowSelect: (start: number) => void
}) {
  const { t, formatDate, formatNumber } = useI18n()
  const [mode, setMode] = useState<'actual' | 'scheduled'>('actual')
  const [picked, setPicked] = useState<number | null>(null)
  const [page, setPage] = useState(0)
  const days = useMemo(() => makeCalendar(from, through, calendar[mode].filter(run => !jobId || run.jobId === jobId)), [calendar, from, through, jobId, mode])
  const slots = days.flatMap(day => day.slots).filter(slot => slot.visible)
  const peak = slots.reduce((busiest, slot) => !busiest || slot.entries.length > busiest.entries.length ? slot : busiest, slots[0])
  const selected = slots.find(slot => slot.start === picked && slot.visible) ?? peak
  const windowStart = selected?.start
  const observed = useMemo(() => windowStart === undefined ? [] :
    proxyWindowActivity(model, windowStart, windowStart + BUCKET, jobId || undefined).filter(proxy => proxy.peakObservedSlots !== null), [model,windowStart,jobId])
  const selectedRows = [...(selected?.entries ?? [])].sort((a, b) => a.start.localeCompare(b.start))
  const lastPage = Math.max(0, Math.ceil(selectedRows.length / PAGE_SIZE) - 1), activePage = Math.min(lastPage, page)
  const utcTime = (at: string | number) => formatDate(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' })
  const date = (at: number) => formatDate(at, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
  function windowLabel(at: number) { return `${date(at)} · ${utcTime(at)}–${utcTime(at + BUCKET)} UTC` }
  function changeMode(next: 'actual' | 'scheduled') { setMode(next); setPage(0); setPicked(null) }
  return <section className={styles.panel} aria-labelledby="deployment-calendar">
    <div className={styles.panelHead}>
      <h2 id="deployment-calendar"><CalendarDays size={17} />{t('Backup calendar')}</h2>
      <div className={styles.segmented} role="group" aria-label={t('Calendar view')}>
        <button aria-pressed={mode === 'scheduled'} onClick={() => changeMode('scheduled')}>{t('Scheduled')}</button>
        <button aria-pressed={mode === 'actual'} onClick={() => changeMode('actual')}>{t('Actual runs')}</button>
      </div>
    </div>
    <div className={styles.calendarBody}>
      <p className={styles.caption}>{mode === 'scheduled'
        ? t('{known} of {total} enabled schedules projected in UTC. Length uses the median completed run.', { known: formatNumber(projectedJobs), total: formatNumber(enabledJobs) })
        : t('Each cell counts the runs that touched a two-hour window (UTC).')} {t('Select a cell to zoom the job timeline.')}</p>
      <div className={styles.calendarScroll}><div className={styles.calendarGrid}>
        <span className={styles.axis}>UTC</span>{Array.from({length:12}, (_, i) => <span className={styles.tick} key={i}>{String(i * 2).padStart(2,'0')}</span>)}
        {days.map(day => <div className={styles.calendarRow} key={day.date}>
          <span className={styles.day}>{date(day.date)}</span>{day.slots.map(slot => {
            const count = slot.entries.length
            const intensity = count && peak?.entries.length ? Math.ceil(count / peak.entries.length * 4) : 0
            const label = `${windowLabel(slot.start)} · ${t('{count} runs', { count: formatNumber(count) })}`
            return slot.visible ? <button key={slot.start} className={styles.cell} data-level={intensity} title={label} aria-label={label} aria-pressed={selected?.start === slot.start}
              onClick={() => { setPicked(slot.start); setPage(0); onWindowSelect(slot.start) }}>{count > 0 && <span>{formatNumber(count)}</span>}</button>
              : <span key={slot.start} className={styles.outside} />
          })}
        </div>)}
      </div></div>
    </div>
    {selected && <div className={styles.window}>
      <div className={styles.windowHead}><strong><Clock3 size={13} />{windowLabel(selected.start)}</strong><span>{t('{count} runs', { count: formatNumber(selectedRows.length) })}</span></div>
      {selectedRows.length > 0 ? <ul className={styles.eventList}>{selectedRows.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE).map((entry, i) => {
        const duration = entry.end ? (Date.parse(entry.end) - Date.parse(entry.start)) / 60000 : null
        const detail = duration !== null && duration >= 0 ? t('{count} min', { count: formatNumber(duration, {maximumFractionDigits:1}) }) : null
        return <li key={(entry.sessionId ?? entry.jobId + entry.start) + i}>
          <Link prefetch={false} href={entry.sessionId ? '/vbr/sessions/' + encodeURIComponent(entry.sessionId) : '/vbr/jobs/' + encodeURIComponent(entry.jobId)}>{entry.jobName}<ArrowUpRight size={12} /></Link>
          <span>{utcTime(entry.start)}{detail && <> · {detail}</>}</span>
        </li>
      })}</ul> : <p className={styles.empty}>{mode === 'scheduled' ? t('No projected runs in this window.') : t('No runs reported in this window.')}</p>}
      {lastPage > 0 && <div className={styles.pager}><button aria-label={t('Previous')} disabled={!activePage} onClick={() => setPage(activePage - 1)}><ChevronLeft size={14} /></button>
        <span>{t('Page {page} of {total}', {page: formatNumber(activePage + 1), total: formatNumber(lastPage + 1)})}</span>
        <button aria-label={t('Next')} disabled={activePage >= lastPage} onClick={() => setPage(activePage + 1)}><ChevronRight size={14} /></button></div>}
      {model.jobs.some(job => (!jobId || job.id===jobId) && job.path==='vmware') && <div className={styles.windowProxies}>
        <strong>{t('VMware proxy load in this window')}</strong>
        {observed.length ? <>
          <small>{t('Peak concurrent disks / configured slots')}</small>
          <ul>{observed.map(proxy=><li key={proxy.id}><span>{proxy.name}</span>
            <span className={styles.meter} data-unknown={!proxy.slots}>{proxy.slots!=null && proxy.slots>0 && <i style={{width:Math.min(100,100*proxy.peakObservedSlots!/proxy.slots)+'%'}}/>}</span>
            <b>{formatNumber(proxy.peakObservedSlots!)} / {proxy.slots===null ? '—' : formatNumber(proxy.slots)}</b>
          </li>)}</ul>
        </> : <p>{t('No timed proxy disk samples in this window.')}</p>}
      </div>}
    </div>}
  </section>
}
