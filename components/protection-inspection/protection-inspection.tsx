'use client'
// Open Backup UI v1.5.0

import { useEffect, useRef, useState } from 'react'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Download, RefreshCw, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { LensSwitcher } from '@/components/lens/lens-switcher'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { veeamApi } from '@/lib/api/veeam-client'
import { observeJobSourceChanges } from '@/lib/job-builder/source-change'
import { downloadInspection } from '@/lib/protection-inspection/export'
import { inspectionTypeLabel, inspectionTypeOptions } from '@/lib/protection-inspection/labels'
import type { InspectionDays, InspectionFilters, InspectionMode, InspectionPage } from '@/lib/protection-inspection/model'
import { InspectionMatrix } from './inspection-matrix'
import ops from '@/components/operations/operations.module.css'
import styles from './inspection.module.css'

type Lens = 'protection-inspection' | 'job-inspection'
type LoadResult = { key: string; page?: InspectionPage; error?: string }

const inspectionResources = [
  'Protected Data inventory','Object restore-point history','Job inventory','Job session history','Backup inventory','Object session history',
]

function inspectionWarning(message: string, t: ReturnType<typeof useI18n>['t'], formatNumber: (value: number) => string) {
  for (const resource of inspectionResources) {
    if (message === resource + ' is partial. Only returned records are shown.')
      return t('{resource} is partial. Only returned records are shown.', { resource: t(resource) })
    if (message === resource + ' is unavailable.')
      return t('{resource} is unavailable.', { resource: t(resource) })
    if (message === 'The connected account cannot read ' + resource.toLowerCase() + '.')
      return t('The connected account cannot read {resource}.', { resource: t(resource) })
  }
  const unmatched = /^(\d+) object sessions could not be linked to a protected workload with confidence\.$/.exec(message)
  if (unmatched) return t('{count} object sessions could not be linked to a protected workload with confidence.', { count: formatNumber(Number(unmatched[1])) })
  return t(message)
}

function updateQuery(changes: Record<string, string | null>, replace = false) {
  const url = new URL(location.href)
  for (const [key, value] of Object.entries(changes)) {
    if (value) url.searchParams.set(key, value)
    else url.searchParams.delete(key)
  }
  const next = url.pathname + url.search + url.hash
  if (next !== location.pathname + location.search + location.hash) {
    if (replace) history.replaceState(null, '', next)
    else history.pushState(null, '', next)
  }
}

export function ProtectionInspection({ view }: { view: Lens }) {
  const { t, formatDate, formatNumber } = useI18n()
  const query = useSearchParams()
  const jobs = view === 'job-inspection'
  const mode: InspectionMode = jobs ? 'jobs' : query.get('mode') === 'tasks' ? 'tasks' : 'points'
  const days: InspectionDays = query.get('days') === '90' ? 90 : query.get('days') === '30' ? 30 : 7
  const limit = query.get('rows') === '50' ? 50 : 25
  const rawOffset = Number(query.get('offset'))
  const offset = Number.isSafeInteger(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset / limit) * limit : 0
  const search = query.get('q') ?? '', job = query.get('job') ?? '', type = query.get('type') ?? ''
  const [draft, setDraft] = useState(search)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const nameLabel = jobs ? t('Job name') : t('Workload name')
  const editing = draft.trim() !== search
  const filters: InspectionFilters = { search: search || undefined, job: job || undefined, type: type || undefined }
  const params = new URLSearchParams({ mode, days: String(days), limit: String(limit), offset: String(offset) })
  for (const [k, value] of Object.entries(filters)) if (value) params.set(k, value)
  const request = params.toString()
  const [revision, setRevision] = useState(0)
  const [sourceVersion, setSourceVersion] = useState(0)
  const [result, setResult] = useState<LoadResult | null>(null)
  const [facets, setFacets] = useState<{ mode: InspectionMode; source: number; value: InspectionPage['facets'] } | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const exportController = useRef<AbortController | null>(null)
  const forceRequest = useRef<string | null>(null)
  const key = [sourceVersion, revision, request].join('|')
  const page = result?.key === key ? result.page : undefined
  const error = result?.key === key ? result.error : undefined
  const options = facets?.source === sourceVersion && facets.mode === mode ? facets.value : undefined

  useEffect(() => {
    function restoreSearch() {
      clearTimeout(searchTimer.current)
      searchTimer.current = undefined
      setDraft(new URL(location.href).searchParams.get('q') ?? '')
    }
    window.addEventListener('popstate', restoreSearch)
    return () => {
      clearTimeout(searchTimer.current)
      window.removeEventListener('popstate', restoreSearch)
    }
  }, [])
  useEffect(() => {
    if (!searchTimer.current && search === (new URL(location.href).searchParams.get('q') ?? '')) setDraft(search)
  }, [search])
  useEffect(() => observeJobSourceChanges(() => {
    exportController.current?.abort()
    forceRequest.current = null
    setResult(null)
    setFacets(null)
    setSourceVersion(value => value + 1)
  }), [])
  useEffect(() => {
    const abort = new AbortController()
    const next = new URLSearchParams(request)
    if (forceRequest.current === request) next.set('refresh', 'true')
    veeamApi.getProtectionInspection(next, abort.signal).then(data => {
      if (abort.signal.aborted) return
      forceRequest.current = null
      setFacets({ mode: data.mode, source: sourceVersion, value: data.facets })
      if (offset && offset >= data.total) {
        updateQuery({ offset: data.total ? String(Math.floor((data.total - 1) / limit) * limit) : null }, true)
      }
      setResult({ key, page: data })
    }).catch((err: Error) => {
      if (!abort.signal.aborted) {
        forceRequest.current = null
        setResult({ key, error: err.message })
      }
    })
    return () => abort.abort()
  }, [key, request, sourceVersion, limit, offset])
  useEffect(() => {
    setExportError('')
    setExporting(false)
    return () => exportController.current?.abort()
  }, [key])

  function searchFor(value: string) {
    clearTimeout(searchTimer.current)
    setDraft(value)
    searchTimer.current = setTimeout(() => {
      searchTimer.current = undefined
      forceRequest.current = null
      updateQuery({ q: value.trim() || null, offset: null }, true)
    }, 200)
  }
  function change(fields: Record<string, string | null>) {
    clearTimeout(searchTimer.current)
    searchTimer.current = undefined
    if ('q' in fields) setDraft(fields.q ?? '')
    forceRequest.current = null
    updateQuery({ q: draft.trim() || null, ...fields, offset: null })
  }
  async function exportRows(format: 'csv' | 'json') {
    if (!page || exportController.current && !exportController.current.signal.aborted) return
    const abort = new AbortController()
    exportController.current = abort
    setExportError('')
    setExporting(true)
    try {
      await downloadInspection(page, filters, format, next => {
        const more = new URLSearchParams(request)
        more.set('offset', String(next))
        return veeamApi.getProtectionInspection(more, abort.signal)
      })
    } catch (err) {
      if (!abort.signal.aborted) setExportError(err instanceof Error ? err.message : t('Export failed.'))
    } finally {
      if (exportController.current === abort) {
        exportController.current = null
        setExporting(false)
      }
    }
  }
  const rangeLabel = (date: string) => formatDate(date, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  const title = jobs ? t('Job Inspection') : t('Protection Inspection')
  const section = jobs ? t('Job sessions') : mode === 'points' ? t('Restore points') : t('Workload sessions')
  return <main className={ops.console}>
    <header className={ops.header}><div><h1>{title}</h1><p>{jobs
      ? t('Inspect daily runs and open the exact job session.')
      : t('Inspect retained restore points and individual workload sessions by day.')}</p></div>
      <div className={ops.headerActions}><div className={ops.headerControls}>
        <LensSwitcher view={view} snapshot={null} loading={false} stale={false} />
        <Button variant="outline" size="sm" disabled={!page && !error} onClick={() => {
          forceRequest.current = request
          setRevision(value => value + 1)
        }}><RefreshCw size={14} className={!page && !error ? 'animate-spin' : ''} />{t('Refresh')}</Button>
      </div>{page && <small className={ops.source} title={page.evidenceFrom && page.evidenceFrom !== page.asOf
        ? t('Oldest source observation {date}', { date: formatDate(page.evidenceFrom, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC' }) : undefined}>
        {t('Updated {date}', { date: formatDate(page.asOf, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) })} UTC</small>}</div>
    </header>
    <div className={styles.toolbar}>
      {!jobs && <div className={styles.switch} role="group" aria-label={t('Evidence type')}>
        <button aria-pressed={mode === 'points'} onClick={() => change({ mode: null })}>{t('Restore points')}</button>
        <button aria-pressed={mode === 'tasks'} onClick={() => change({ mode: 'tasks' })}>{t('Workload sessions')}</button>
      </div>}
      <label className={styles.field}><span>{t('Time window')}</span><select value={days} onChange={e => change({ days: e.target.value })}>
        {[7, 30, 90].map(value => <option key={value} value={value}>{t('{count} days', { count: value })}</option>)}</select></label>
      <label className={styles.search}><span>{nameLabel}</span><div><Search size={15} aria-hidden />
        <input type="search" value={draft} placeholder={nameLabel} onChange={e => searchFor(e.target.value)} maxLength={160} />
      </div></label>
      <label className={styles.field}><span>{t('Job')}</span><select value={job} onChange={e => change({ job: e.target.value })}>
        <option value="">{t('All jobs')}</option>
        {job && !options?.jobs.some(item => item.id === job) && <option value={job}>{job}</option>}
        {options?.jobs.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
      <label className={styles.field}><span>{jobs ? t('Job type') : t('Object type')}</span><select value={type} onChange={e => change({ type: e.target.value })}>
        <option value="">{t('All types')}</option>
        {type && !options?.types.includes(type) && <option value={type}>{inspectionTypeLabel(t, type)}</option>}
        {inspectionTypeOptions(t, options?.types ?? []).map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}</select></label>
      {(draft || search || job || type) && <button className={styles.clear} onClick={() => change({ q: null, job: null, type: null })}>{t('Clear filters')}</button>}
    </div>
    {page && (!page.inventoryComplete || page.warnings.length > 0) && <details className={styles.notes}><summary>{t('Data coverage notes')}</summary>
      {!page.inventoryComplete && <p>{t('VBR returned a partial inventory.')}</p>}
      {page.warnings.map(warning => <p key={warning}>{inspectionWarning(warning,t,formatNumber)}</p>)}</details>}
    <section className={styles.card} aria-label={section} aria-busy={!page && !error}>
      <div className={styles.cardHead}><div><h2><CalendarDays size={17} aria-hidden />{section}</h2>
        {page && page.dates.length > 0 && <small>{rangeLabel(page.dates[0])} – {rangeLabel(page.dates[page.dates.length - 1])} · UTC</small>}
      </div><DropdownMenu><DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" disabled={!page || !page.total || exporting || editing}><Download size={14} />{exporting ? t('Exporting…') : t('Export')}<ChevronDown size={13} /></Button>
      </DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => void exportRows('csv')}>{t('Export CSV')}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void exportRows('json')}>{t('Export JSON')}</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>
      {exportError && <p role="alert" className={styles.error}>{t(exportError)}</p>}
      {error ? <p role="alert" className={styles.error}>{t(error)}</p> : !page ? <div className={styles.loading}><DataLoading compact /></div>
        : page.rows.length ? <InspectionMatrix key={key} page={page} /> : <p className={styles.empty}>{t('No matching records')}</p>}
      <div className={styles.footer}><span aria-live="polite">{page && (page.total ? t('{start}–{end} of {count}', {
        start: formatNumber(page.offset + 1), end: formatNumber(page.offset + page.rows.length), count: formatNumber(page.total)
      }) : formatNumber(0))}</span>
        <label>{t('Rows per page')}<select value={limit} onChange={e => change({ rows: e.target.value })}><option>25</option><option>50</option></select></label>
        <Button size="icon" variant="outline" aria-label={t('Previous page')} disabled={editing || !page || !offset} onClick={() => updateQuery({ offset: String(Math.max(0, offset - limit)) })}><ChevronLeft size={16} /></Button>
        <Button size="icon" variant="outline" aria-label={t('Next page')} disabled={editing || page?.nextOffset == null} onClick={() => updateQuery({ offset: String(page?.nextOffset) })}><ChevronRight size={16} /></Button>
      </div>
    </section>
  </main>
}
