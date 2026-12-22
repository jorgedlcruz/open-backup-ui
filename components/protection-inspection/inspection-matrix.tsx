'use client'
// Open Backup UI v1.6.0

import { memo, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { ArrowUpRight, Box, CalendarDays, Check, Circle, Clock3, ChevronRight, Database, Folder, Layers3, Monitor, Network, Server, Shield, TriangleAlert, X } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { inspectionCell, inspectionDayComplete, inspectionOutcomeCounts, type InspectionEvent, type InspectionMode, type InspectionPage, type InspectionRow } from '@/lib/protection-inspection/model'
import { formatBytes } from '@/lib/utils'
import { inspectionTypeLabel } from '@/lib/protection-inspection/labels'
import styles from './inspection.module.css'

type State = ReturnType<typeof inspectionCell>['state']
type Selection = { row: InspectionRow; date: string; events: InspectionEvent[]; unassigned?: InspectionEvent[]; state: State; complete: boolean }
const stateNames: Record<State, string> = {
  retained: 'Restore point', success: 'Succeeded', warning: 'Warning', failed: 'Failed',
  running: 'Running', other: 'Other', empty: 'No sessions', unknown: 'Unknown'
}
const shortTime: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hourCycle: 'h23' }
const fullDate: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }
const workloadIcons = new Map([
  ['Virtual machine', Box], ['File share', Folder], ['Virtual network', Network],
  ['Cosmos DB', Database], ['Azure SQL', Database], ['PostgreSQL', Database],
  ['VM', Box], ['Directory', Folder], ['Amazon EFS', Folder], ['Amazon VPC', Network], ['Amazon RDS', Database], ['Amazon DynamoDB', Database],
  ['Windows agent computer', Server], ['Linux agent computer', Server], ['Microsoft Entra ID tenant', Shield],
])

function stateName(state: State, mode: InspectionMode) {
  return state === 'empty' && mode === 'points' ? 'No retained points' : stateNames[state]
}

function jobRunLink(event: InspectionEvent, mode: InspectionMode) {
  if (event.jobHref) return event.jobHref
  if (mode !== 'tasks') return event.href
  if (event.jobId && event.jobSessionId) {
    return '/vbr/jobs/' + encodeURIComponent(event.jobId) + '?' + new URLSearchParams({ session: event.jobSessionId })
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

function EventRecord({ event, mode }: { event: InspectionEvent; mode: InspectionMode }) {
  const { t, formatDate } = useI18n()
  const jobHref = jobRunLink(event, mode)
  const showSession = event.href && (mode === 'tasks' || !event.jobName || event.jobHref)
  return <article className={styles.event}>
    <header><time dateTime={event.at}><Clock3 aria-hidden />{formatDate(event.at, { ...shortTime, second: '2-digit' })} UTC</time>
      <span className={styles.stateMark} data-state={event.status}><StateMark state={event.status} />{t(stateNames[event.status])}</span></header>
    <dl>
      <dt>{t('Job')}</dt><dd>{jobHref && event.jobName ? <Link href={jobHref}>{event.jobName}<ArrowUpRight size={13} aria-hidden /></Link> : event.jobName || t('Not reported')}</dd>
      {event.kind && <><dt>{t('Type')}</dt><dd>{inspectionTypeLabel(t, event.kind)}</dd></>}
      <dt>{t(sizeLabel(event))}</dt><dd>{event.sizeBytes == null ? t('Not reported') : formatBytes(event.sizeBytes)}</dd>
    </dl>
    {(showSession || event.pointHref) && <div className={styles.eventLinks}>
      {showSession && event.href && <Link href={event.href}>{mode === 'tasks' ? t('Open workload session') : t('View session')}<ArrowUpRight size={13} aria-hidden /></Link>}
      {event.pointHref && <Link href={event.pointHref}>{t('View restore point')}<ArrowUpRight size={13} aria-hidden /></Link>}
    </div>}
    <details className={styles.recordId}><summary><ChevronRight size={13} aria-hidden />{t('Record ID')}</summary><code>{event.id}</code></details>
  </article>
}

function Detail({ selected, mode, platform }: { selected: Selection; mode: InspectionMode; platform?: InspectionPage['platform'] }) {
  const { t, formatDate } = useI18n()
  const [visibleCount, setVisibleCount] = useState(25)
  const [visibleUnassigned, setVisibleUnassigned] = useState(5)
  const { row, date, events, state, unassigned } = selected
  const groupTitle = useId()
  return <><SheetHeader className={styles.detailHeader}>
    <div className={styles.dateLabel}><CalendarDays size={15} aria-hidden /><time dateTime={date}>{formatDate(date, fullDate)} · UTC</time></div>
    <SheetTitle tabIndex={-1}>{row.name}</SheetTitle>
    <SheetDescription>{inspectionTypeLabel(t, row.type)}{row.objectRef && <> · {row.objectRef}</>}{state !== 'unknown' && <> · {countText(mode, events.length, t)}</>}</SheetDescription>
    {row.href && <Link href={row.href} className={styles.detailLink}>{mode === 'jobs' ? t('View job') : t('View protected object')}<ArrowUpRight size={14} aria-hidden /></Link>}
  </SheetHeader><div className={styles.detailBody}>
    {!selected.complete && events.length > 0 && !unassigned && <p className={styles.partial}><TriangleAlert size={15} aria-hidden />{t('Some records may be missing.')}</p>}
    {!events.length && !unassigned && <div className={styles.emptyDay}><CalendarDays aria-hidden size={23} /><strong>{t(stateName(state, mode))}</strong>
      {state === 'unknown' && <p>{platform === 'vbazure' ? t('The Azure appliance returned incomplete records for this day.') : t('VBR did not return complete evidence for this day.')}</p>}</div>}
    {unassigned && events.length > 0 && <h3 className={styles.evidenceHeading}>{t('Confirmed workload sessions')}</h3>}
    {events.slice(0, visibleCount).map(event => <EventRecord key={event.id} event={event} mode={mode} />)}
    {events.length > visibleCount && <Button variant="outline" size="sm" onClick={() => setVisibleCount(count => count + 25)}>{t('Show more')}</Button>}
    {unassigned && <section aria-labelledby={groupTitle} className={styles.unassigned}>
      <h3 id={groupTitle} className={styles.evidenceHeading}>{t('Unconfirmed workload matches')}</h3>
      <p>{t('VBR recorded these tasks, but the session evidence does not identify a single protected object.')}</p>
      {unassigned.slice(0, visibleUnassigned).map(event => <EventRecord key={event.id} event={event} mode="tasks" />)}
      {unassigned.length > visibleUnassigned && <Button variant="outline" size="sm" onClick={() => setVisibleUnassigned(count => count + 25)}>{t('Show more')}</Button>}
    </section>}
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
    case 'End': col = table.tBodies[0].rows[row].querySelectorAll('button[data-col]').length - 1; break
    default: return
  }
  event.preventDefault()
  const next = table.querySelector<HTMLButtonElement>(`button[data-row="${row}"][data-col="${col}"]`)
  if (next) {
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    next.focus({ preventScroll: true })
  }
}

type GridProps = {
  page: InspectionPage
  summary?: ReactNode
  inspect: (selection: Selection, button: HTMLButtonElement) => void
  preview: (selection: Selection, button: HTMLButtonElement) => void
  dismiss: () => void
  hintId: string
  selected: Selection | null
}
const Grid = memo(function Grid({ page, summary, inspect, preview, dismiss, hintId, selected }: GridProps) {
  const { t, formatDate, formatNumber } = useI18n()
  const scroller = useRef<HTMLDivElement>(null)
  const dates = useMemo(() => page.dates.map(date => ({
    date, title: formatDate(date, fullDate), month: formatDate(date, { month: 'short', year: 'numeric', timeZone: 'UTC' }),
    weekday: formatDate(date, { weekday: page.dates.length <= 7 ? 'short' : 'narrow', timeZone: 'UTC' }),
    day: formatDate(date, { day: 'numeric', timeZone: 'UTC' }), weekdayIndex: new Date(date).getUTCDay()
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
  const unresolvedByCell = useMemo(() => {
    const byCell = new Map<string, InspectionEvent[]>()
    if (page.mode !== 'tasks') return byCell
    for (const { event, candidateIds } of page.unassignedTasks ?? []) {
      if (!event.href) continue
      const date = event.at.slice(0, 10)
      for (const id of candidateIds) {
        const key = id + '/' + date
        const entries = byCell.get(key)
        if (entries) entries.push(event)
        else byCell.set(key, [event])
      }
    }
    return byCell
  }, [page.mode, page.unassignedTasks])
  const rows = useMemo(() => page.rows.map(row => {
    const byDay = new Map<string, InspectionEvent[]>()
    for (const event of row.events) {
      const date = event.at.slice(0, 10)
      const group = byDay.get(date) ?? []
      group.push(event)
      byDay.set(date, group)
    }
    const cells = dates.map(({ date }): Selection => {
      const events = byDay.get(date) ?? []
      const complete = inspectionDayComplete(row, date)
      return { row, date, events, complete, state: inspectionCell(events, complete).state, unassigned: unresolvedByCell.get(row.id + '/' + date) }
    })
    return { row, cells, observedDays: cells.filter(cell => cell.events.length > 0).length, partial: cells.some(cell => !cell.complete) }
  }), [page.rows, dates, unresolvedByCell])
  const legend = useMemo(() => {
    const present = new Set(rows.flatMap(({ cells }) => cells.map(cell => cell.state)))
    const ordered: State[] = page.mode === 'points' ? ['retained', 'failed', 'empty', 'unknown'] : ['success', 'warning', 'failed', 'running', 'other', 'empty', 'unknown']
    return ordered.filter(state => present.has(state))
  }, [page.mode, rows])
  const today = new Date().toISOString().slice(0, 10)
  const totalLabel = t(page.mode === 'points' ? 'Days with restore points' : 'Days with sessions')
  useEffect(() => {
    const element = scroller.current
    if (!element) return
    const measure = () => {
      const needsScroll = element.scrollWidth > element.clientWidth + 1
      const wasScrollable = element.dataset.scrollable === 'true'
      element.dataset.scrollable = String(needsScroll)
      if (needsScroll && !wasScrollable) element.scrollLeft = element.scrollWidth
    }
    delete element.dataset.scrollable
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [dates])
  return <><div className={styles.reportInfo}>{summary}<div className={styles.legend}>{legend.map(state => <span key={state}>
    <i className={styles.stateMark} data-state={state} aria-hidden><StateMark state={state} /></i>{t(stateName(state, page.mode))}</span>)}</div></div>
    <div className={styles.scroller} ref={scroller} onScroll={dismiss}>
    <table className={styles.matrix} data-short={dates.length <= 7} aria-label={page.mode === 'jobs' ? t('Job sessions') : page.mode === 'points' ? t('Restore points') : t('Workload sessions')}
      style={{ '--day-count': dates.length } as CSSProperties}>
      <colgroup><col className={styles.nameColumn} /><col span={dates.length} className={styles.dayColumn} /><col className={styles.totalColumn} /></colgroup>
      <thead><tr><th rowSpan={2} scope="col" className={styles.identity}>{page.mode === 'jobs' ? t('Job name') : t('Workload name')}</th>
        {months.map(month => <th key={month.key} colSpan={month.span} scope="colgroup" className={styles.month} title={month.title}><span>{month.title}</span></th>)}
        <th rowSpan={2} scope="col" className={styles.dayTotal}>{totalLabel}</th></tr>
        <tr>{dates.map(item => <th key={item.date} title={item.title} scope="col" aria-label={item.title} aria-current={item.date === today ? 'date' : undefined}
          data-week={item.weekdayIndex === 1} data-weekend={item.weekdayIndex === 0 || item.weekdayIndex === 6}>
          <small>{item.weekday}</small>{item.day}
        </th>)}</tr></thead>
      <tbody>{rows.map(({ row, cells, observedDays, partial }, ri) => {
        const Icon = page.mode === 'jobs' ? Layers3 : workloadIcons.get(row.type) ?? Monitor
        const unknownTotal = !observedDays && partial
        const totalTitle = [totalLabel, unknownTotal ? t('Unknown') : formatNumber(observedDays), partial && t('Some records may be missing.')].filter(Boolean).join(' · ')
        return <tr key={row.id}><th scope="row" className={styles.identity}>
        <div className={styles.name}><div>{row.href ? <Link href={row.href} title={row.name}>{row.name}</Link> : <strong title={row.name}>{row.name}</strong>}
            <small title={[inspectionTypeLabel(t, row.type), row.objectRef].filter(Boolean).join(' · ')}><Icon size={12} aria-hidden />{inspectionTypeLabel(t, row.type)}{row.objectRef && <> · {row.objectRef}</>}</small></div></div></th>
        {cells.map((cell, ci) => {
          const count = cell.events.length
          const label = [row.name, row.objectRef, dates[ci].title, count ? countText(page.mode, count, t) : '', t(stateName(cell.state, page.mode)), cell.unassigned && t('Unconfirmed workload matches')].filter(Boolean).join(' · ')
          return <td key={cell.date} data-week={dates[ci].weekdayIndex === 1}><button
            className={styles.tile} type="button" data-state={cell.state} data-row={ri} data-col={ci}
            tabIndex={ci === dates.length - 1 ? 0 : -1} aria-label={label} aria-describedby={hintId} aria-haspopup="dialog"
            aria-expanded={selected?.row.id === row.id && selected.date === cell.date}
            onKeyDown={moveFocus} onFocus={e => preview(cell, e.currentTarget)} onBlur={dismiss}
            onPointerEnter={e => { if (e.pointerType !== 'touch') preview(cell, e.currentTarget) }} onPointerLeave={dismiss}
            onClick={e => inspect(cell, e.currentTarget)}>
            <span className={styles.signal+' '+styles.stateMark} data-state={cell.state} aria-hidden>
              <StateMark state={cell.state} />{count > 1 && <b>{count > 99 ? '99+' : formatNumber(count)}</b>}
            </span>
          </button></td>
        })}<td className={styles.dayTotal} title={totalTitle}>
          <span aria-hidden>{unknownTotal ? '—' : formatNumber(observedDays)}</span><span className="sr-only">{totalTitle}</span>
        </td></tr>})}</tbody>
    </table></div></>
})

export function InspectionMatrix({ page, summary }: { page: InspectionPage; summary?: ReactNode }) {
  const { t, formatDate, formatNumber } = useI18n()
  const hintId = useId()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<Selection | null>(null)
  const [open, setOpen] = useState(false)
  const [hovered, setHovered] = useState<{ selection: Selection; x: number; y: number; above: boolean } | null>(null)
  // Keep the table stable while the pointer moves between cells.
  const handlers = useMemo(() => ({
    inspect(cell: Selection, button: HTMLButtonElement) {
      trigger.current = button
      setHovered(null)
      setSelected(cell)
      setOpen(true)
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
  const cell = hovered?.selection
  const outcomes = cell && page.mode !== 'points' && cell.events.length > 1 ? inspectionOutcomeCounts(cell.events) : {}
  const breakdown = (['failed', 'warning', 'running', 'other', 'success'] as const).flatMap(status => {
    const count = outcomes[status]
    return count ? [`${t(stateNames[status])} ${formatNumber(count)}`] : []
  })
  return <><p className="sr-only" id={hintId}>{t('Use the arrow keys to move between days and rows. Press Enter for details.')}</p>
    <Grid page={page} summary={summary} hintId={hintId} selected={open ? selected : null} {...handlers} />
    {hovered && cell && !open && createPortal(<div className={styles.tooltip} aria-hidden style={{
      left: hovered.x, top: hovered.y, transform: hovered.above ? 'translateY(-100%)' : undefined
    }}><strong>{cell.row.name}</strong><small>{formatDate(cell.date, fullDate)} UTC · {cell.events.length ? countText(page.mode, cell.events.length, t) : t(stateName(cell.state, page.mode))}</small>
      {breakdown.length > 1 && <small>{breakdown.join(' · ')}</small>}
      {cell.events.slice(0, 3).map(event => <div key={event.id}><time>{formatDate(event.at, shortTime)}</time><span>{event.jobName || (event.kind ? inspectionTypeLabel(t, event.kind) : t(stateNames[event.status]))}</span>
        {event.sizeBytes != null && <b>{formatBytes(event.sizeBytes, 1)}</b>}</div>)}
      {cell.events.length > 3 && <small>{t('Open to see all records')}</small>}
      {cell.unassigned ? <small>{t('Unconfirmed workload matches')}</small> : !cell.complete && cell.events.length > 0 && <small>{t('Some records may be missing.')}</small>}
    </div>, document.body)}
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent ref={sheet} className={styles.sheet} onOpenAutoFocus={e => {
        e.preventDefault()
        sheet.current?.querySelector<HTMLElement>('[data-slot="sheet-title"]')?.focus({ preventScroll: true })
      }} onCloseAutoFocus={e => { e.preventDefault(); trigger.current?.focus({ preventScroll: true }); handlers.dismiss() }}>
        {selected && <Detail key={selected.row.id + selected.date} selected={selected} mode={page.mode} platform={page.platform} />}
      </SheetContent>
    </Sheet>
  </>
}
