'use client'
// Open Backup UI v1.6.0
import { azureMessage } from '@/lib/vbazure/recovery-messages'

import { useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ChevronDown, ChevronLeft, ChevronRight, Download } from 'lucide-react'
import { SearchBox, Notice } from '@/components/investigation/shared'
import { FilterFacet } from '@/components/operations/filter-facet'
import { FilterFields } from '@/components/operations/filter-fields'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { InspectionMatrix } from '@/components/protection-inspection/inspection-matrix'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { downloadInspection } from '@/lib/protection-inspection/export'
import { inspectionJobOptions, inspectionTypeOptions } from '@/lib/protection-inspection/labels'
import { inspectionRowExclusions, inspectionSessionStatuses, inspectionWindows } from '@/lib/protection-inspection/model'
import { azureAtlasPage, azureAtlasSnapshot, type AtlasFilters } from '@/lib/vbazure/atlas'
import { AzureHeader } from './azure-header'
import { InventoryWarnings } from './presentation'
import { useAzureInventory } from './use-inventory'
import ops from '@/components/operations/operations.module.css'
import styles from '@/components/protection-inspection/inspection.module.css'

type Changes = Record<string, string | string[] | null>

function update(changes: Changes, replace = false) {
  const url = new URL(window.location.href)
  url.searchParams.delete('offset')
  for (const [key, value] of Object.entries(changes)) {
    url.searchParams.delete(key)
    if (Array.isArray(value)) {
      for (const entry of value) url.searchParams.append(key, entry)
    } else if (value) url.searchParams.set(key, value)
  }
  if (replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
}

const cleanFilters = { q: null, object: null, type: null, policy: null, region: null, protection: null, status: null, hide: null }

export function AzureAtlas() {
  const query = useSearchParams()
  const { t, locale, formatNumber } = useI18n()
  const [exportError, setExportError] = useState('')
  const [exporting, setExporting] = useState(false)
  const mode = query.get('mode') === 'tasks' ? 'tasks' : 'points'
  const tasks = mode === 'tasks'
  const days = query.get('days') === '30' ? 30 : 7
  const limit = query.get('rows') === '50' ? 50 : 25
  const offset = Number(query.get('offset'))
  const { data, asOf, sourceName, loading, error, refresh } = useAzureInventory({ history: tasks, days })
  const get = (key: string) => [...new Set(query.getAll(key).filter(Boolean))]
  const job = get('policy'), type = get('type'), region = get('region'), protection = get('protection')
  const status = tasks ? inspectionSessionStatuses.filter(value => query.getAll('status').includes(value)) : []
  const hide = tasks ? inspectionRowExclusions.filter(value => query.getAll('hide').includes(value)) : []
  const pointState = tasks ? [] : ['retained', 'failed', 'empty', 'unknown'].filter(value => query.getAll('status').includes(value))
  const rowId = query.get('object') || undefined
  const search = query.get('q') ?? ''
  const filters: AtlasFilters = { job, type, status, hide, search, rowId, region, protection, pointState }
  const activeCount = [job, type, status, hide, pointState, region, protection].reduce((n, values) => n + values.length, 0)
    + Number(!!search) + Number(!!rowId)
  const protectionKey = JSON.stringify(protection), regionKey = JSON.stringify(region)
  const snapshot = useMemo(() => data && azureAtlasSnapshot(data, mode, days, {
    protection: JSON.parse(protectionKey), region: JSON.parse(regionKey),
  }), [data, mode, days, protectionKey, regionKey])
  function pageAt(start: number) {
    return azureAtlasPage(snapshot!, filters, start, limit)
  }
  const requested = Number.isSafeInteger(offset) && offset >= 0 ? Math.floor(offset / limit) * limit : 0
  const current = snapshot && pageAt(requested)
  const page = current && requested && !current.rows.length ? pageAt(0) : current
  const format = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })
  const regionNames = Array.from(new Set(data?.objects.map(item => item.region || 'Unknown'))).sort()
  const types = Array.from(new Set(data?.objects.map(item => item.type))).sort()
  const kinds = new Set<string>(data?.objects.flatMap(item => [...item.protection, ...(tasks ? item.tasks : item.points).map(event => event.kind)]))
  const policies = inspectionJobOptions(t, data?.policies ?? [], job)
  const summary = page && <div className={styles.summary}>
    <h2>{t('Objects')} <strong>{formatNumber(page.total)}</strong></h2>
    <span>{format.formatRange(new Date(page.dates[0]), new Date(page.dates.at(-1)!))} · UTC</span>
    {rowId && <Button size="sm" variant="ghost" onClick={() => update({ object: null })}>{t('Show all objects')}</Button>}
  </div>

  async function download(format: 'csv' | 'json') {
    if (!page || exporting) return
    setExporting(true)
    setExportError('')
    try {
      await downloadInspection(page, filters, format, async start => pageAt(start))
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Export failed.')
    } finally {
      setExporting(false)
    }
  }
  const actions = <DropdownMenu>
    <DropdownMenuTrigger asChild><Button variant="outline" size="sm" disabled={!page?.total || loading || exporting}>
      <Download size={14} />{exporting ? t('Exporting…') : t('Export')}
    </Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem onSelect={() => void download('csv')}>{t('Export CSV')}</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void download('json')}>{t('Export JSON')}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>

  return <main className={ops.console} data-inspection-report>
    <AzureHeader view="atlas" asOf={asOf} sourceName={sourceName} refreshing={loading} onRefresh={refresh} actions={actions} />
    {error && <Notice error>{azureMessage(t, error)}</Notice>}
    {data && <InventoryWarnings data={data} />}
    <section className={ops.panel + ' ' + styles.report} aria-label={t('Object Atlas')} aria-busy={loading}>
      <FilterWorkspace label={t('Grid filters')} activeCount={activeCount} onClear={() => update(cleanFilters)}
        search={<SearchBox label={t('Search objects')} value={search} onChange={q => update({ q: q.slice(0, 160) }, true)} />}
        actions={<div className={styles.reportToolbar}>
          <label className={styles.inlineSelect}>
            <span aria-hidden>{t('View')}</span>
            <select aria-label={t('Evidence type')} value={mode} onChange={e => update({ mode: e.target.value, status: null, hide: null })}>
              <option value="points">{t('Restore points')}</option><option value="tasks">{t('Object sessions')}</option>
            </select><ChevronDown size={13} aria-hidden />
          </label>
          <label className={styles.inlineSelect}>
            <span>{t('Time window')}</span><select value={days} onChange={e => update({ days: e.target.value })}>
              {inspectionWindows.map(value => <option key={value} value={value}>{t('{count} days', { count: value })}</option>)}
            </select><ChevronDown size={13} aria-hidden />
          </label>
        </div>}
        filters={<FilterFields>
          <FilterFacet title={t('Protection type')} selected={protection} defaultOpen onChange={values => update({ protection: values })}
            options={['Snapshot', 'Backup', 'Archive', 'Continuous', 'Other'].filter(value => kinds.has(value) || protection.includes(value))
              .map(value => ({ value, label: t(value) }))} />
          <FilterFacet title={t('Object type')} options={inspectionTypeOptions(t, types)} selected={type} defaultOpen onChange={values => update({ type: values })} />
          <FilterFacet title={t('Job or policy')} options={policies} selected={job} defaultOpen singleLine onChange={values => update({ policy: values })} />
          <FilterFacet title={t('Region')} options={regionNames.map(value => ({ value, label: value === 'Unknown' ? t(value) : value }))} selected={region} defaultOpen onChange={values => update({ region: values })} />
          {tasks ? <>
            <FilterFacet title={t('Session outcomes')} selected={status} onChange={values => update({ status: values })} defaultOpen options={[
              { value: 'failed', label: t('Failed') }, { value: 'warning', label: t('Warning') },
              { value: 'success', label: t('Succeeded') }, { value: 'running', label: t('Running') }, { value: 'other', label: t('Other') },
            ]} />
            <FilterFacet title={t('Hide rows')} selected={hide} onChange={values => update({ hide: values })} defaultOpen options={[
              { value: 'empty', label: t('No sessions or only Unknown/Other') },
              { value: 'successOnly', label: t('Successful sessions only') },
            ]} />
          </> : <FilterFacet title={t('Restore point status')} selected={pointState} onChange={values => update({ status: values })} defaultOpen options={[
            { value: 'retained', label: t('Retained') }, { value: 'failed', label: t('Corrupted') },
            { value: 'empty', label: t('No retained points') }, { value: 'unknown', label: t('Incomplete history') },
          ]} />}
        </FilterFields>}>
        {exportError && <p role="alert" className={styles.error}>{t(exportError)}</p>}
        {!page ? (!error && <div className={styles.loading}><DataLoading compact status={tasks
          ? t('Reading individual object sessions from Azure. The first request may take a few minutes.')
          : t('Reading retained Azure restore points…')} /></div>)
          : page.rows.length ? <InspectionMatrix key={query.toString() + page.asOf} page={page} summary={summary} />
            : <><div className={styles.reportInfo}>{summary}</div><p className={styles.empty}>
              {page.inventoryComplete ? t('No matching records') : t('No matching records in the available data.')}
            </p></>}
        {page && page.total > 25 && <div className={styles.footer}>
          <span>{t('{start}–{end} of {count}', {
            start: formatNumber(page.offset + 1), end: formatNumber(page.offset + page.rows.length), count: formatNumber(page.total),
          })}</span>
          <label>{t('Rows per page')}<select value={limit} onChange={e => update({ rows: e.target.value })}><option>25</option><option>50</option></select></label>
          <Button size="icon" variant="outline" aria-label={t('Previous page')} disabled={!page.offset}
            onClick={() => update({ offset: String(Math.max(0, page.offset - limit)) })}><ChevronLeft size={16} /></Button>
          <Button size="icon" variant="outline" aria-label={t('Next page')} disabled={page.nextOffset == null}
            onClick={() => update({ offset: String(page.nextOffset) })}><ChevronRight size={16} /></Button>
        </div>}
      </FilterWorkspace>
    </section>
  </main>
}
