'use client'
// Open Backup UI v1.6.0
import { useState, type ReactNode } from 'react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useSearchParams } from 'next/navigation'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { FilterFacet } from '@/components/operations/filter-facet'
import { FilterFields } from '@/components/operations/filter-fields'
import { Empty, Pager, Panel, SearchBox } from '@/components/investigation/shared'
import { Export } from '@/components/vbm-jobs/shared'
import { SortableGrid } from '@/components/ui/sortable-grid'
import type { SortColumn } from '@/lib/grid-sort'
import ops from '@/components/operations/operations.module.css'
import styles from './azure.module.css'

type Facet<T> = { key:string; label:string; values:(item:T)=>string[]; display?:(id:string)=>string }
type Column<T> = SortColumn<T> & { label:string; render?:(item:T)=>ReactNode }

export function updateQuery(changes: Record<string, string | string[] | null>, replace = false) {
  const url = new URL(window.location.href)
  for (const [key, value] of Object.entries(changes)) {
    url.searchParams.delete(key)
    if (Array.isArray(value)) value.forEach(item => url.searchParams.append(key, item))
    else if (value) url.searchParams.set(key, value)
  }
  if (replace) history.replaceState(null, '', url)
  else history.pushState(null, '', url)
}

export function InventoryTable<T extends {id:string}>({title, name, rows, fields, columns, search, placeholder, actions, subtitle}: {
  title:string; name:string; rows:T[]; fields:Facet<T>[]; columns:Column<T>[]
  search:(row:T)=>string[]; placeholder:string; actions?:ReactNode; subtitle?:string
}) {
  const { t, locale, formatNumber } = useI18n()
  const params = useSearchParams()
  const [page, setPage] = useState(0)
  const query = params.get('q') ?? ''
  const needle = query.trim().toLocaleLowerCase(locale)
  const facets = fields.map(field => {
    const selected = params.getAll(field.key)
    const counts = new Map<string, number>()
    for (const row of rows) {
      for (const value of new Set(field.values(row))) if (value) counts.set(value, (counts.get(value) ?? 0) + 1)
    }
    const options = Array.from(new Set([...counts.keys(), ...selected]), value => ({
      value, label: field.display?.(value) || value, count:counts.get(value) ?? 0,
    })).sort((a,b) => a.label.localeCompare(b.label, locale))
    return {...field, selected, options}
  })
  const matched = rows.filter(row => (!needle || search(row).some(value => value.toLocaleLowerCase(locale).includes(needle))) &&
    facets.every(field => !field.selected.length || field.values(row).some(value => field.selected.includes(value))))
  const size = 25
  const current = Math.min(page, Math.max(0, Math.ceil(matched.length / size) - 1))
  function update(key:string, value:string|string[]) {
    setPage(0)
    updateQuery({[key]:value}, key === 'q')
  }
  function clear() {
    setPage(0)
    updateQuery(Object.fromEntries(['q',...fields.map(f=>f.key)].map(key => [key,null])))
  }
  const active = facets.reduce((n, f) => n + f.selected.length, Number(Boolean(query)))
  const records = matched.map(item => Object.fromEntries([['ID',item.id], ...columns.map(c => [c.label,c.value(item)])]))
  return <Panel title={title} subtitle={subtitle} action={<span className={ops.smallTag}>{t('{count} matching', { count: formatNumber(matched.length) })}</span>}>
    <FilterWorkspace label={t('Grid filters')} activeCount={active} onClear={clear}
      search={<SearchBox label={placeholder} value={query} onChange={value=>update('q',value)} />}
      actions={<>{name!=='jobs' && actions}<Export name={'azure-' + name} rows={records}/>{name==='jobs' && actions}</>}
      filters={<FilterFields>{facets.map((field,i)=><FilterFacet key={field.key} title={field.label}
        options={field.options} selected={field.selected} defaultOpen={i < 2}
        singleLine={field.key === 'policy'} onChange={values=>update(field.key,values)}/>)}</FilterFields>}>
      {matched.length ? <>
        <SortableGrid rows={matched} columns={columns} onSortChange={()=>setPage(0)} scope="matching records">
          {sorted=><div className={ops.tableScroll}>
            <table className={ops.table+' '+styles.grid} aria-label={t(title)}>
              <thead><tr>{columns.map(c=><th key={c.id}>{t(c.label)}</th>)}</tr></thead>
              <tbody>{sorted.slice(current*size,(current+1)*size).map(row=><tr key={row.id}>
                {columns.map(c=><td key={c.id}>{c.render ? c.render(row) : String(c.value(row) ?? '—')}</td>)}
              </tr>)}</tbody>
            </table>
          </div>}
        </SortableGrid>
        <Pager page={current} size={size} count={matched.length} onChange={setPage} label={title}/>
      </> : <Empty>{active ? t('No matching results') : t('No data')}</Empty>}
    </FilterWorkspace>
  </Panel>
}
