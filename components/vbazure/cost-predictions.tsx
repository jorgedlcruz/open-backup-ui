'use client'
// Open Backup UI v1.6.0

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { ChartNoAxesCombined, ChevronDown, Info, TriangleAlert } from 'lucide-react'
import { Pager, SearchBox } from '@/components/investigation/shared'
import { matchingPredictions } from '@/lib/vbazure/cost-atlas'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { costCategories, costKeys, costSummary, type CostFilters, type AzureCostPolicy, type CostCategory } from '@/lib/vbazure/costs'
import { CostMap } from './cost-map'
import { hrefFor } from '@/lib/vbazure/links'
import ops from '@/components/operations/operations.module.css'
import styles from './cost.module.css'

const colors: Record<CostCategory, string> = {
  snapshotCost: '#2cb5af', backupCost: '#3b82ed', archiveCost: '#a17ae8',
  continuousBackupCost: '#7a86e8', trafficCost: '#edaa43', transactionCost: '#d57694',
}

function PolicyNotes({ policies }: { policies: AzureCostPolicy[] }) {
  const { formatNumber } = useI18n()
  const notes = policies.filter(policy => policy.warnings.length || policy.assumptions.length)
  if (!notes.length) return null
  return <details className={styles.notes}>
    <summary><Info size={15} /> Estimate assumptions and recommendations <ChevronDown size={14} /></summary>
    {notes.map(policy => <div key={policy.id}>
      <strong>{policy.name}</strong>
      <p>{policy.assumptions.map(({ label, ratio }) =>
        label + ' ' + formatNumber(ratio, { style: 'percent', maximumFractionDigits: 2 })).join(' · ')}</p>
      {policy.warnings.map((warning, index) => <p key={index}>{warning}</p>)}
    </div>)}
  </details>
}

export function CostPredictions({ estimates, filters, annual, selectRegion, clear }: {
  estimates: AzureCostPolicy[]; filters: CostFilters; annual: boolean
  selectRegion: (region: string) => void; clear: () => void
}) {
  const { locale, formatNumber } = useI18n()
  const { currency, regions, search, policies } = filters
  const currencyFormat = useMemo(() => currency && new Intl.NumberFormat(locale, { style: 'currency', currency }), [currency, locale])
  const money = (value: number | null | undefined) => value == null || !currencyFormat
    ? '—' : currencyFormat.format(annual ? value * 12 : value)
  const summary = useMemo(() => costSummary(matchingPredictions(estimates, search), { ...filters, search: '' }), [estimates, filters, search])
  const categories = costKeys.filter(key => summary.costs[key] !== undefined)
  const entries = summary.entries
  const visiblePolicies = Array.from(new Set(entries.map(entry => entry.policy)))
  const issues = estimates.filter(policy => policy.issue && (!policies.length || policies.includes(policy.id)) &&
    (!policy.currency || policy.currency === currency))
  const filterCount = Number(Boolean(search)) + policies.length + regions.length
  if (!estimates.length) return <div className={ops.empty}>No Azure policies were reported by this appliance.</div>

  return <>
    {!!issues.length && <details className={styles.excluded} open={!entries.length}>
      <summary><TriangleAlert size={14} /> {formatNumber(issues.length)} {issues.length === 1 ? 'policy' : 'policies'} with limited or unavailable pricing <ChevronDown size={14} /></summary>
      {issues.map(policy => <p key={policy.id}><strong>{policy.name}</strong> · {policy.issue}</p>)}
    </details>}
    {!entries.length ? <div className={ops.empty}>
      {filterCount ? <>No current estimates match these filters.<Button variant="outline" size="sm" onClick={clear}>Reset filters</Button></>
        : 'The appliance returned no object estimates for the enabled policies.'}
    </div> : <>
      <div className={styles.hero}>
        <CostMap regions={summary.regions} selected={regions} money={money} onSelect={selectRegion} />
        <div className={styles.breakdown}>
          <h2><ChartNoAxesCombined size={17} /> {annual ? 'Annual' : 'Monthly'} estimate</h2>
          <div className={styles.amount}><strong>{money(summary.total)}</strong><span>{currency}</span></div>
          <p>{formatNumber(summary.objectCount)} {summary.objectCount === 1 ? 'object' : 'objects'} · {formatNumber(summary.policyCount)} {summary.policyCount === 1 ? 'policy' : 'policies'}</p>
          {!!summary.total && <div className={styles.bar} aria-hidden="true">
            {categories.map(key => (summary.costs[key] ?? 0) > 0 && <span key={key}
              style={{ flexGrow: summary.costs[key] ?? 0, backgroundColor: colors[key] }} />)}
          </div>}
          <dl>{categories.map(key => <div key={key}>
            <dt><i style={{ backgroundColor: colors[key] }} />{costCategories[key]}</dt>
            <dd>{money(summary.costs[key])}</dd>
          </div>)}</dl>
          {!!summary.unknown && <p className={styles.warning}>{summary.unknown} unpriced {summary.unknown === 1 ? 'item' : 'items'} excluded.</p>}
          <p className={styles.caption}>{annual ? 'Monthly prediction × 12, assuming the same policy settings.' : 'Veeam predictions by source region. Actual Azure charges may vary.'}</p>
        </div>
      </div>
      <PolicyNotes policies={visiblePolicies} />
      <ObjectPrices key={JSON.stringify(filters)} entries={entries} categories={categories} annual={annual}
        money={money} selectRegion={selectRegion} />
    </>}
  </>
}

function ObjectPrices({ entries, categories, annual, money, selectRegion }: {
  entries: ReturnType<typeof costSummary>['entries']; categories: CostCategory[]; annual: boolean
  money: (value: number | null | undefined) => string; selectRegion: (region: string) => void
}) {
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const query = search.trim().toLocaleLowerCase()
  const matching = entries.filter(({ row }) => row.name.toLocaleLowerCase().includes(query))
  const pageSize = 25
  const current = Math.min(page, Math.max(0, Math.ceil(matching.length / pageSize) - 1))
  return <details className={styles.objects}>
    <summary>Current estimates by object <span>{entries.length}</span><ChevronDown size={14} /></summary>
    <div className={styles.search}><SearchBox label="Search protected objects" value={search} onChange={value => { setSearch(value); setPage(0) }} /></div>
    {matching.length ? <>
      <div className={ops.tableScroll}>
        <table className={ops.table + ' ' + styles.table}>
          <thead><tr><th>Protected object</th><th>Job or policy</th><th>Region</th>
            {categories.map(key => <th key={key}>{costCategories[key]}</th>)}
            <th>{annual ? 'Annual' : 'Monthly'} total</th></tr></thead>
          <tbody>{matching.slice(current * pageSize, (current + 1) * pageSize).map(({ policy, row }) =>
            <tr key={policy.id + ':' + row.id}>
              <td><Link href={hrefFor('objects',row.objectId ? {object:row.objectId} : {q:row.name})}>{row.name}</Link><small>{policy.type}</small></td>
              <td><Link href={hrefFor('jobs',{policy:policy.id})}>{policy.name}</Link><small>{policy.mode}</small></td>
              <td><button type="button" onClick={() => selectRegion(row.region)}>{row.region}</button></td>
              {categories.map(key => <td key={key}>{money(row.costs[key])}</td>)}
              <td><strong>{money(row.total)}</strong></td>
            </tr>)}</tbody>
        </table>
      </div>
      <Pager page={current} count={matching.length} size={pageSize} onChange={setPage} label="object estimates" />
    </> : <div className={ops.empty}>No matching protected objects.</div>}
  </details>
}
