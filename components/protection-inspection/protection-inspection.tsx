'use client'
// Open Backup UI v1.5.0

import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Download, RefreshCw } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { LensSwitcher } from '@/components/lens/lens-switcher'
import { inspectionLensPreview } from '@/lib/lens/previews'
import { SearchBox } from '@/components/investigation/shared'
import { FilterFacet } from '@/components/operations/filter-facet'
import { FilterFields } from '@/components/operations/filter-fields'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { veeamApi } from '@/lib/api/veeam-client'
import { ApplicationRequestError } from '@/lib/api/application-request'
import { observeJobSourceChanges } from '@/lib/job-builder/source-change'
import { activeGridFilters } from '@/lib/operations/grid-filters'
import { downloadInspection } from '@/lib/protection-inspection/export'
import { inspectionJobOptions, inspectionTypeOptions } from '@/lib/protection-inspection/labels'
import { azureMembershipMaxPasses, inspectionRowExclusions, inspectionSessionStatuses, inspectionWindows, type InspectionFilters, type InspectionMode, type InspectionPage } from '@/lib/protection-inspection/model'
import { parseInspectionDays } from '@/lib/protection-inspection/query'
import { InspectionMatrix } from './inspection-matrix'
import ops from '@/components/operations/operations.module.css'
import styles from './inspection.module.css'

type Lens = 'protection-inspection' | 'job-inspection'
type LoadResult = { key: string; page?: InspectionPage; error?: string }

type QueryChanges = Record<string, string | string[] | null> & { q?: string | null }

function updateQuery(changes: QueryChanges, replace = false) {
  const url = new URL(location.href)
  for (const [key, value] of Object.entries(changes)) {
    url.searchParams.delete(key)
    if (Array.isArray(value)) {
      for (const entry of value) url.searchParams.append(key, entry)
    } else if (value) url.searchParams.set(key, value)
  }
  const next = url.pathname + url.search + url.hash
  if (next !== location.pathname + location.search + location.hash) {
    if (replace) history.replaceState(null, '', next)
    else history.pushState(null, '', next)
  }
}

export function ProtectionInspection({ view }: { view: Lens }) {
  const { t, locale, formatDate, formatNumber } = useI18n()
  const query = useSearchParams()
  const jobs = view === 'job-inspection'
  const mode: InspectionMode = jobs ? 'jobs' : query.get('mode') === 'tasks' ? 'tasks' : 'points'
  const requestedDays = query.get('days')
  const days = requestedDays === '90' ? 30 : parseInspectionDays(requestedDays) ?? 7
  const limit = query.get('rows') === '50' ? 50 : 25
  const rawOffset = Number(query.get('offset'))
  const offset = Number.isSafeInteger(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset / limit) * limit : 0
  const search = query.get('q') ?? ''
  const selectedJobs = [...new Set(query.getAll('job').filter(Boolean))]
  const selectedTypes = [...new Set(query.getAll('type').filter(Boolean))]
  const sessionMode = mode !== 'points'
  const selectedStatuses = sessionMode ? inspectionSessionStatuses.filter(status => query.getAll('status').includes(status)) : []
  const excludedRows = sessionMode ? inspectionRowExclusions.filter(rule => query.getAll('hide').includes(rule)) : []
  const [draft, setDraft] = useState(search)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const editing = draft.trim() !== search
  const filters: InspectionFilters = { search: search || undefined,
    job: selectedJobs.length > 1 ? selectedJobs : selectedJobs[0],
    type: selectedTypes.length > 1 ? selectedTypes : selectedTypes[0],
    status: selectedStatuses.length ? selectedStatuses : undefined,
    hide: excludedRows.length ? excludedRows : undefined }
  const params = new URLSearchParams({ mode, days: String(days), limit: String(limit), offset: String(offset) })
  if (search) params.set('search', search)
  for (const job of selectedJobs) params.append('job', job)
  for (const type of selectedTypes) params.append('type', type)
  for (const status of selectedStatuses) params.append('status', status)
  for (const rule of excludedRows) params.append('hide', rule)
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
  const inspection = useMemo(() => page ? inspectionLensPreview(page) : null, [page])
  const error = result?.key === key ? result.error : undefined
  const options = facets?.source === sourceVersion && facets.mode === mode ? facets.value : undefined
  const jobOptions = inspectionJobOptions(t, options?.jobs ?? [], selectedJobs)
  const typeOptions = inspectionTypeOptions(t, [...new Set([...(options?.types ?? []), ...selectedTypes])])
  const activeCount = activeGridFilters({ query: draft, job: selectedJobs, type: selectedTypes, status: selectedStatuses, hide: excludedRows })

  useEffect(() => {
    if (requestedDays === '90') updateQuery({ days: '30' }, true)
  }, [requestedDays])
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
    let timer: ReturnType<typeof setTimeout> | undefined
    let passes = 0
    let previous: InspectionPage | undefined
    async function load() {
      passes++
      try {
        const data = await veeamApi.getProtectionInspection(next, abort.signal)
        if (abort.signal.aborted) return
        forceRequest.current = null
        next.delete('refresh')
        setFacets({ mode: data.mode, source: sourceVersion, value: data.facets })
        if (offset && offset >= data.total) {
          updateQuery({ offset: data.total ? String(Math.floor((data.total - 1) / limit) * limit) : null }, true)
        }
        previous = data
        setResult({ key, page: data })
        if (data.azureMembershipPending && passes < azureMembershipMaxPasses) {
          // Allow the server's 15-second partial cache to expire before continuing.
          timer = setTimeout(load, 20_000)
        }
      } catch (err) {
        if (!abort.signal.aborted) {
          forceRequest.current = null
          const accessDenied = err instanceof ApplicationRequestError && (err.kind === 'access' || err.status === 401 || err.status === 403)
          if (accessDenied) setFacets(null)
          setResult({ key, page: accessDenied ? undefined : previous, error: err instanceof Error ? err.message : String(err) })
        }
      }
    }
    void load()
    return () => { clearTimeout(timer); abort.abort() }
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
  function change(fields: QueryChanges) {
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
  const rangeFormatter = useMemo(() => new Intl.DateTimeFormat(locale, {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'
  }), [locale])
  const title = jobs ? t('Job Inspection') : t('Protection Inspection')
  const section = jobs ? t('Job sessions') : mode === 'points' ? t('Restore points') : t('Workload sessions')
  const summary = page && <div className={styles.summary}>
    <h2>{jobs ? t('Jobs') : t('Workloads')} <strong>{formatNumber(page.total)}</strong></h2>
    {page.dates.length > 0 && <span>{rangeFormatter.formatRange(new Date(page.dates[0]), new Date(page.dates[page.dates.length - 1]))} · UTC</span>}
  </div>
  return <main className={ops.console} data-inspection-report>
    <header className={styles.reportHeader}>
      <div><h1>{title}</h1>
        {page && <small className={ops.source} title={page.evidenceFrom && page.evidenceFrom !== page.asOf
          ? t('Oldest source observation {date}', { date: formatDate(page.evidenceFrom, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC' }) : undefined}>
          {t('Updated {date}', { date: formatDate(page.asOf, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) })} UTC
          {page.azureMembershipPending && <> · {t('Partial')}</>}
        </small>}
      </div>
      <div className={styles.pageActions}>
        <LensSwitcher view={view} snapshot={null} inspection={inspection} loading={!page && !error} stale={!!error} />
        <Button variant="outline" size="sm" disabled={!page && !error} onClick={() => {
          forceRequest.current = request
          setRevision(value => value + 1)
        }}><RefreshCw size={14} className={!page && !error ? 'animate-spin' : ''} />{t('Refresh')}</Button>
        <DropdownMenu><DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" disabled={!page || !page.total || exporting || editing}>
            <Download size={14} />{exporting ? t('Exporting…') : t('Export')}
          </Button>
        </DropdownMenuTrigger><DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void exportRows('csv')}>{t('Export CSV')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void exportRows('json')}>{t('Export JSON')}</DropdownMenuItem>
        </DropdownMenuContent></DropdownMenu>
      </div>
    </header>
    <section className={`${ops.panel} ${styles.report}`} aria-label={section} aria-busy={!page && !error}>
      <FilterWorkspace label="Grid filters" activeCount={activeCount}
        search={<SearchBox label={jobs ? 'Search jobs' : 'Search workloads'} value={draft}
          onChange={value => searchFor(value.slice(0, 160))} />}
        onClear={() => change({ q: null, job: null, type: null, status: null, hide: null })}
        actions={<div className={styles.reportToolbar}>
          {!jobs && <label className={styles.inlineSelect}>
            <span aria-hidden>{t('View')}</span>
            <select aria-label={t('Evidence type')} value={mode} onChange={e => change({ mode: e.target.value === 'points' ? null : 'tasks' })}>
              <option value="points">{t('Restore points')}</option><option value="tasks">{t('Workload sessions')}</option>
            </select>
            <ChevronDown size={13} aria-hidden />
          </label>}
          <label className={styles.inlineSelect}>
            <span>{t('Time window')}</span>
            <select value={days} onChange={e => change({ days: e.target.value })}>
              {inspectionWindows.map(value => <option key={value} value={value}>{t('{count} days', { count: value })}</option>)}
            </select><ChevronDown size={13} aria-hidden />
          </label>
        </div>}
        filters={<FilterFields>
          {sessionMode && <>
            <FilterFacet title="Session outcomes" selected={selectedStatuses} onChange={status => change({ status })} defaultOpen options={[
              { value: 'failed', label: t('Failed') }, { value: 'warning', label: t('Warning') },
              { value: 'success', label: t('Succeeded') }, { value: 'running', label: t('Running') },
              { value: 'other', label: t('Other') },
            ]} />
            <FilterFacet title="Hide rows" selected={excludedRows} onChange={hide => change({ hide })} defaultOpen options={[
              { value: 'empty', label: t('No sessions or only Unknown/Other') }, { value: 'successOnly', label: t('Successful sessions only') },
            ]} />
          </>}
          <FilterFacet title="Job" options={jobOptions} selected={selectedJobs} onChange={job => change({ job })} defaultOpen singleLine />
          <FilterFacet title={jobs ? 'Job type' : 'Object type'} options={typeOptions}
            selected={selectedTypes} onChange={type => change({ type })} defaultOpen />
        </FilterFields>}>
        {exportError && <p role="alert" className={styles.error}>{t(exportError)}</p>}
        {error && <p role="alert" className={styles.error}>{t(error)}</p>}
        {!page ? (!error && <div className={styles.loading}><DataLoading compact /></div>)
          : page.rows.length ? <InspectionMatrix key={key} page={page} summary={summary} /> : <><div className={styles.reportInfo}>{summary}</div><p className={styles.empty}>
            {page.inventoryComplete ? t('No matching records') : t('No matching records in the available data.')}
          </p></>}
        {page && page.total > 25 && <div className={styles.footer}>
          <span aria-live="polite">{t('{start}–{end} of {count}', {
            start: formatNumber(page.offset + 1), end: formatNumber(page.offset + page.rows.length), count: formatNumber(page.total)
          })}</span>
          <label>{t('Rows per page')}<select value={limit} onChange={e => change({ rows: e.target.value })}><option>25</option><option>50</option></select></label>
          {page.total > limit && <>
            <Button size="icon" variant="outline" aria-label={t('Previous page')} disabled={editing || !offset} onClick={() => updateQuery({ offset: String(Math.max(0, offset - limit)) })}><ChevronLeft size={16} /></Button>
            <Button size="icon" variant="outline" aria-label={t('Next page')} disabled={editing || page.nextOffset == null} onClick={() => updateQuery({ offset: String(page.nextOffset) })}><ChevronRight size={16} /></Button>
          </>}
        </div>}
      </FilterWorkspace>
    </section>
  </main>
}
