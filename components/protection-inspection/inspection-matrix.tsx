'use client'
// Open Backup UI v1.4.0

import { memo, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Check, Circle, Clock3, Layers3, Monitor, TriangleAlert, X } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { inspectionCell, type InspectionEvent, type InspectionMode, type InspectionPage, type InspectionRow } from '@/lib/protection-inspection/model'
import { formatBytes } from '@/lib/utils'
import { inspectionTypeLabel } from '@/lib/protection-inspection/labels'
import styles from './inspection.module.css'

type State = ReturnType<typeof inspectionCell>['state']
type Selection = { row: InspectionRow; date: string; events: InspectionEvent[]; state: State }
const stateNames: Record<State, string> = {
  retained: 'Restore point', success: 'Succeeded', warning: 'Warning', failed: 'Failed',
  running: 'Running', other: 'Other', empty: 'No sessions', unknown: 'Unknown'
}
const shortTime: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hourCycle: 'h23' }
const fullDate: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }

function stateName(state: State, mode: InspectionMode) {
  return state === 'empty' && mode === 'points' ? 'No retained points' : stateNames[state]
}

function jobRunLink(event: InspectionEvent, mode: InspectionMode) {
  if (mode !== 'tasks') return event.href
  if (event.jobId && event.sessionId) {
    return '/vbr/jobs/' + encodeURIComponent(event.jobId) + '?' + new URLSearchParams({ session: event.sessionId })
  }
}
function StateMark({ state }: { state: State }) {
  switch (state) {
    case 'retained': case 'success': return <Check />
    case 'warning': return <TriangleAlert />
    case 'failed': return <X />
    case 'running': return <Clock3 />
    case 'other': return <Circle />
    case 'empty': return <span>–</span>
    case 'unknown': return <span>?</span>
  }
}

function sizeLabel(event: InspectionEvent) {
  switch (event.sizeKind) {
    case 'original': return 'Original size'
    case 'processed': return 'Processed'
    case 'transferred': return 'Transferred'
    case 'stored': return 'Stored size'
    default: return 'Size'
  }
}
function countText(mode: InspectionMode, count: number, t: ReturnType<typeof useI18n>['t']) {
  if (mode === 'points') return count === 1 ? t('1 restore point') : t('{count} restore points', { count })
  return count === 1 ? t('1 session') : t('{count} sessions', { count })
}

function Detail({ selected, mode }: { selected: Selection; mode: InspectionMode }) {
  const { t, formatDate } = useI18n()
  const { row, date, events, state } = selected
  return <><SheetHeader className={styles.detailHeader}>
    <span>{formatDate(date, fullDate)} · UTC</span>
    <SheetTitle>{row.name}</SheetTitle>
    <SheetDescription>{inspectionTypeLabel(t, row.type)} · {events.length ? countText(mode, events.length, t) : t(stateName(state, mode))}</SheetDescription>
    {row.href && <Link href={row.href} className={styles.detailLink}>{mode === 'jobs' ? t('View job') : t('View protected object')}<ArrowUpRight size={14} /></Link>}
  </SheetHeader><div className={styles.detailBody}>
    {!row.complete && events.length > 0 && <p className={styles.partial}>{t('Some records may be missing.')}</p>}
    {!events.length && <p>{state === 'unknown' ? t('VBR did not return complete evidence for this day.') : t(stateName(state, mode))}</p>}
    {events.map(event => {
      const jobHref = jobRunLink(event, mode)
      return <article key={event.id} className={styles.event}>
      <header><time dateTime={event.at}>{formatDate(event.at, { ...shortTime, second: '2-digit' })} UTC</time>
        <span data-state={event.status}><StateMark state={event.status} />{t(stateNames[event.status])}</span></header>
      <dl>
        {event.kind && <><dt>{t('Type')}</dt><dd>{inspectionTypeLabel(t, event.kind)}</dd></>}
        <dt>{t('Job')}</dt><dd>{jobHref && event.jobName ? <Link href={jobHref}>{event.jobName}<ArrowUpRight size={13} /></Link> : event.jobName || t('Not reported')}</dd>
        <dt>{t(sizeLabel(event))}</dt><dd>{event.sizeBytes == null ? t('Not reported') : formatBytes(event.sizeBytes)}</dd>
        <dt>{t('Record ID')}</dt><dd className={styles.recordId}>{event.id}</dd>
      </dl>
      <div className={styles.eventLinks}>
        {event.href && (mode === 'tasks' || !event.jobName) && <Link href={event.href}>{mode === 'tasks' ? t('Open workload session') : t('View session')}<ArrowUpRight size={13} /></Link>}
        {event.pointHref && <Link href={event.pointHref}>{t('View restore point')}<ArrowUpRight size={13} /></Link>}
      </div>
    </article>})}
  </div></>
}

function moveFocus(event: KeyboardEvent<HTMLButtonElement>) {
  let row = Number(event.currentTarget.dataset.row), col = Number(event.currentTarget.dataset.col)
  const table = event.currentTarget.closest('table')
  if (!table) return
  switch (event.key) {
    case 'ArrowLeft': col--; break
    case 'ArrowRight': col++; break
    case 'ArrowUp': row--; break
    case 'ArrowDown': row++; break
    case 'Home': col = 0; break
    case 'End': col = table.tBodies[0].rows[row].cells.length - 2; break
    default: return
  }
  event.preventDefault()
  table.querySelector<HTMLButtonElement>(`button[data-row="${row}"][data-col="${col}"]`)?.focus()
}

type GridProps = {
  page: InspectionPage
  inspect: (selection: Selection, button: HTMLButtonElement) => void
  preview: (selection: Selection, button: HTMLButtonElement) => void
  dismiss: () => void
  hintId: string
}
const Grid = memo(function Grid({ page, inspect, preview, dismiss, hintId }: GridProps) {
  const { t, formatDate, formatNumber } = useI18n()
  const scroller = useRef<HTMLDivElement>(null)
  const dates = useMemo(() => page.dates.map(date => ({
    date, title: formatDate(date, fullDate), month: formatDate(date, { month: 'short', year: 'numeric', timeZone: 'UTC' }),
    weekday: formatDate(date, { weekday: 'short', timeZone: 'UTC' }), day: formatDate(date, { day: 'numeric', timeZone: 'UTC' }),
    weekStart: new Date(date).getUTCDay() === 1
  })), [page.dates, formatDate])
  const months = useMemo(() => {
    const groups: { key: string; title: string; span: number }[] = []
    for (const item of dates) {
      const key = item.date.slice(0, 7)
      const last = groups.at(-1)
      if (last?.key === key) last.span++
      else groups.push({ key, title: item.month, span: 1 })
    }
    return groups
  }, [dates])
  const rows = useMemo(() => page.rows.map(row => {
    const byDay = new Map<string, InspectionEvent[]>()
    for (const event of row.events) {
      const date = event.at.slice(0, 10)
      const group = byDay.get(date) ?? []
      group.push(event)
      byDay.set(date, group)
    }
    return { row, cells: dates.map(({ date }): Selection => {
      const events = byDay.get(date) ?? []
      return { row, date, events, state: inspectionCell(events, row.complete).state }
    }) }
  }), [page.rows, dates])
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth
  }, [dates])
  return <div className={styles.scroller} ref={scroller} onScroll={dismiss} onMouseLeave={dismiss}>
    <table className={styles.matrix} aria-label={page.mode === 'jobs' ? t('Job sessions') : page.mode === 'points' ? t('Restore points') : t('Workload sessions')}
      style={{ minWidth: `calc(var(--name-width) + ${dates.length * 32}px)` }}>
      <colgroup><col className={styles.nameColumn} />{dates.map(item => <col key={item.date}/>)}</colgroup>
      <thead><tr><th rowSpan={2} scope="col" className={styles.identity}>{page.mode === 'jobs' ? t('Job name') : t('Workload name')}</th>
        {months.map(month => <th key={month.key} colSpan={month.span} className={styles.month} title={month.title}><span>{month.title}</span></th>)}</tr>
        <tr>{dates.map(item => <th key={item.date} title={item.title} scope="col" aria-label={item.title} data-week={item.weekStart}>
          {dates.length <= 7 && <small>{item.weekday}</small>}{item.day}
        </th>)}</tr></thead>
      <tbody>{rows.map(({ row, cells }, ri) => <tr key={row.id}><th scope="row" className={styles.identity}>
        <div className={styles.name}>{page.mode === 'jobs' ? <Layers3 size={15} /> : <Monitor size={15} />}
          <div>{row.href ? <Link href={row.href} title={row.name}>{row.name}</Link> : <strong title={row.name}>{row.name}</strong>}
            <small title={row.type}>{inspectionTypeLabel(t, row.type)}</small></div></div></th>
        {cells.map((cell, ci) => {
          const count = cell.events.length
          const label = [row.name, dates[ci].title, count ? countText(page.mode, count, t) : '', t(stateName(cell.state, page.mode))].filter(Boolean).join(' · ')
          return <td key={cell.date} data-week={dates[ci].weekStart}><button
            className={styles.tile} type="button" data-state={cell.state} data-row={ri} data-col={ci}
            tabIndex={ci === dates.length - 1 ? 0 : -1} aria-label={label} aria-describedby={hintId} aria-haspopup="dialog"
            onKeyDown={moveFocus} onFocus={e => preview(cell, e.currentTarget)} onBlur={dismiss}
            onMouseEnter={e => preview(cell, e.currentTarget)} onClick={e => inspect(cell, e.currentTarget)}>
            <StateMark state={cell.state} />{count > 1 && <b>{count > 99 ? '99+' : formatNumber(count)}</b>}
          </button></td>
        })}</tr>)}</tbody>
    </table></div>
})

export function InspectionMatrix({ page }: { page: InspectionPage }) {
  const { t, formatDate } = useI18n()
  const hintId = useId()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const [selected, setSelected] = useState<Selection | null>(null)
  const [hovered, setHovered] = useState<{ selection: Selection; x: number; y: number; above: boolean } | null>(null)
  // Keep the table stable when the pointer moves across up to 4,500 cells.
  const handlers = useMemo(() => ({
    inspect(cell: Selection, button: HTMLButtonElement) {
      trigger.current = button
      setHovered(null)
      setSelected(cell)
    },
    preview(cell: Selection, button: HTMLButtonElement) {
      const rect = button.getBoundingClientRect()
      const above = window.innerHeight - rect.bottom < 225 && rect.top > 225
      setHovered({ selection: cell, x: Math.max(8, Math.min(window.innerWidth - 300, rect.left)), y: above ? rect.top - 8 : rect.bottom + 8, above })
    },
    dismiss() { setHovered(null) }
  }), [])
  useEffect(() => {
    function escape(e: globalThis.KeyboardEvent) { if (e.key === 'Escape') handlers.dismiss() }
    window.addEventListener('scroll', handlers.dismiss, true)
    window.addEventListener('resize', handlers.dismiss)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('scroll', handlers.dismiss, true)
      window.removeEventListener('resize', handlers.dismiss)
      window.removeEventListener('keydown', escape)
    }
  }, [handlers])
  const states: State[] = page.mode === 'points' ? ['retained', 'empty', 'unknown'] : ['success', 'warning', 'failed', 'running', 'other', 'empty', 'unknown']
  const cell = hovered?.selection
  return <><div className={styles.legend}>{states.map(state => <span key={state}>
    <i data-state={state}><StateMark state={state} /></i>{t(stateName(state, page.mode))}</span>)}</div>
    <p className="sr-only" id={hintId}>{t('Use the arrow keys to move between days and rows. Press Enter for details.')}</p>
    <Grid page={page} hintId={hintId} {...handlers} />
    {hovered && cell && !selected && <div className={styles.tooltip} aria-hidden style={{
      left: hovered.x, top: hovered.y, transform: hovered.above ? 'translateY(-100%)' : undefined
    }}><strong>{cell.row.name}</strong><small>{formatDate(cell.date, fullDate)} UTC · {cell.events.length ? countText(page.mode, cell.events.length, t) : t(stateName(cell.state, page.mode))}</small>
      {cell.events.slice(0, 3).map(event => <div key={event.id}><time>{formatDate(event.at, shortTime)}</time><span>{event.jobName || (event.kind ? inspectionTypeLabel(t, event.kind) : t(stateNames[event.status]))}</span>
        {event.sizeBytes != null && <b>{formatBytes(event.sizeBytes, 1)}</b>}</div>)}
      {cell.events.length > 3 && <small>{t('Open to see all records')}</small>}
      {!cell.row.complete && cell.events.length > 0 && <small>{t('Some records may be missing.')}</small>}
    </div>}
    <Sheet open={selected !== null} onOpenChange={open => { if (!open) setSelected(null) }}>
      <SheetContent className={styles.sheet} onCloseAutoFocus={e => { e.preventDefault(); trigger.current?.focus({ preventScroll: true }); handlers.dismiss() }}>
        {selected && <Detail selected={selected} mode={page.mode} />}
      </SheetContent>
    </Sheet>
  </>
}
