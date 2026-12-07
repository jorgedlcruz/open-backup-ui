'use client'
// Open Backup UI v1.4.0
import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { Pager, Panel, SearchBox } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { veeamApi } from '@/lib/api/veeam-client'
import { searchText, sourceLabel } from '@/lib/overview/directory'
import type { HistorySource } from '@/lib/overview/history'
import { matchesPulseCategory, pulseCategoryOptions, pulseDataPlatforms, type PulseFilters } from '@/lib/overview/pulse-filters'
import { parseHorizonDate, type HorizonWorkload, type RecoveryHorizon } from '@/lib/overview/recovery-horizon'
import styles from './recovery-horizon-card.module.css'

const labels = { all: 'All', found: 'Point available', none: 'No point by this date', unknown: 'History unknown' }
type Tab = keyof typeof labels
const tabs: Tab[] = ['all', 'found', 'none', 'unknown']
const typeLabels = new Map(pulseCategoryOptions.map(option => [option.id, option.label]))
const pageSize = 5
type Response = { key: string; data?: RecoveryHorizon; failed?: boolean }

function useHorizon(source: HistorySource, scope: string | null, date: string | null, attempt: number) {
  const key = scope && date ? JSON.stringify([scope, date, attempt]) : null
  const [response, setResponse] = useState<Response>()
  useEffect(() => {
    if (!key || !date) return
    const controller = new AbortController()
    veeamApi.getRecoveryHorizon(source, date, controller.signal)
      .then(data => { if (!controller.signal.aborted) setResponse({key, data}) })
      .catch(() => { if (!controller.signal.aborted) setResponse({key, failed: true}) })
    return () => controller.abort()
  }, [source, key, date])
  return key ? {source, ...(response?.key === key ? response : {})} : null
}

function HorizonResults({rows}: {rows: HorizonWorkload[]}) {
  const {t, formatNumber, formatDate} = useI18n()
  const [tab, setTab] = useState<Tab>('all')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const counts = { all: rows.length, found: 0, none: 0, unknown: 0 }
  for (const row of rows) counts[row.status]++
  const filtered = rows.filter(row => (tab === 'all' || row.status === tab) && searchText(search,
    [row.name, t(sourceLabel(row.source,row.category)), t(typeLabels.get(row.category) ?? 'Unknown')]))
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1))
  return <>
    <div className={styles.toolbar}>
      <div role="group" aria-label={t('Status')} className={styles.tabs}>{tabs.map(value =>
        <button type="button" key={value} aria-pressed={tab === value} onClick={() => {setTab(value); setPage(0)}}>
          {t(labels[value])} <strong>{formatNumber(counts[value])}</strong>
        </button>)}</div>
      <SearchBox label="Search workloads" value={search} onChange={value => {setSearch(value); setPage(0)}}/>
    </div>
    {filtered.length ? <div className={styles.scroll}><table className={styles.table}>
      <thead><tr><th scope="col">{t('Workload')}</th><th scope="col">{t('Platform')}</th>
        <th scope="col">{t('Restore point')} · UTC</th></tr></thead>
      <tbody>{filtered.slice(current * pageSize, (current + 1) * pageSize).map(row =>
        <tr key={row.source + '/' + row.id}>
          <th scope="row">{row.name}<small>{t(typeLabels.get(row.category) ?? 'Unknown')}</small></th>
          <td>{t(sourceLabel(row.source,row.category))}</td>
          <td>{row.status === 'found' && row.point ?
            <Link href={row.point.href} prefetch={false} aria-label={t('View restore point') + ' · ' + row.name + ' · ' + row.point.at}>
              <time dateTime={row.point.at}>{formatDate(row.point.at, {year:'numeric', month:'short', day:'numeric', hour:'numeric', minute:'2-digit', second:'2-digit', timeZone:'UTC'})}</time>
              <ArrowUpRight size={14} aria-hidden="true"/>
            </Link> : <span className={styles.muted}>{t(labels[row.status])}</span>}</td>
        </tr>)}</tbody>
    </table></div> : <p className={styles.note}>{t('No matching results')}</p>}
    {filtered.length > pageSize && <Pager label="Workloads" page={current} count={filtered.length} size={pageSize} onChange={setPage}/>}
  </>
}

export function RecoveryHorizonCard({vbr, vbm, filters, date, onDate}: {
  vbr: string | null; vbm: string | null; filters: PulseFilters; date: string | null; onDate: (date: string) => void
}) {
  const {t, formatDate} = useI18n()
  const today = new Date().toISOString().slice(0, 10)
  const selected = parseHorizonDate(date)?.date ?? null
  const [attempt, setAttempt] = useState(0)
  const sources = pulseDataPlatforms(filters)
  const backup = useHorizon('vbr', sources.includes('vbr') ? vbr : null, selected, attempt)
  const cloud = useHorizon('vbm', sources.includes('vbm') ? vbm : null, selected, attempt)
  const responses = [backup, cloud].filter(part => part !== null)
  const waiting = responses.filter(part => !part.data && !part.failed)
  const notes = responses.flatMap(part => (part.failed ? ['Unavailable'] : part.data?.warnings ?? [])
    .map(message => t(sourceLabel(part.source)) + ' · ' + t(message)))
  const rows = responses.flatMap(part => part.data?.rows ?? [])
    .filter(row => matchesPulseCategory(filters,row.source,row.category))
    .sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const value = new FormData(event.currentTarget).get('date')
    if (typeof value !== 'string' || !parseHorizonDate(value)) return
    if (value === selected) setAttempt(current => current + 1)
    else onDate(value)
  }
  return <Panel className={styles.card} title="How far back can I recover?"
    subtitle="Find the latest retained restore point for each workload through the end of a UTC date.">
    <form className={styles.form} onSubmit={submit}>
      <label>{t('Recovery date')}<input key={selected ?? ''} name="date" type="date" required min="0001-01-01" max={today} defaultValue={selected ?? today}/></label>
      <Button type="submit" size="sm" variant="outline">{t('Check date')}</Button>
    </form>
    {selected && <>
      <p className={styles.heading}>{t('Results for {date}', {date: formatDate(selected + 'T00:00:00Z', {year:'numeric', month:'short', day:'numeric', timeZone:'UTC'})})}</p>
      {!!waiting.length && <div className={styles.note}><DataLoading compact status={[t('Loading records…'), ...waiting.map(part => t(sourceLabel(part.source)))].join(' · ')}/></div>}
      {!!notes.length && <ul className={styles.note} role="status">{notes.map(note => <li key={note}>{note}</li>)}</ul>}
      {responses.some(part => part.data) && <HorizonResults key={[selected, ...sources, ...filters.categories].join('/')} rows={rows}/>}
      {!responses.length && <p className={styles.note}>{t('No matching results')}</p>}
    </>}
  </Panel>
}
