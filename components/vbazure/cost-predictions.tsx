'use client'
// Open Backup UI v1.6.0

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { ChartNoAxesCombined, ChevronDown, Info, TriangleAlert } from 'lucide-react'
import { Pager, SearchBox } from '@/components/investigation/shared'
import { FilterFacet } from '@/components/operations/filter-facet'
import { FilterFields } from '@/components/operations/filter-fields'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { costCategories, costKeys, costSummary, type AzureCosts, type AzureCostPolicy, type CostCategory } from '@/lib/vbazure/costs'
import { CostMap } from './cost-map'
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

export function CostPredictions({ estimates, initialRegion, initialCurrency }: AzureCosts & {
  initialRegion?: string; initialCurrency?: string
}) {
  const { locale, formatNumber } = useI18n()
  const [search, setSearch] = useState('')
  const [policies, setPolicies] = useState<string[]>([])
  const [regions, setRegions] = useState<string[]>(initialRegion ? [initialRegion] : [])
  const [annual, setAnnual] = useState(false)
  const [unit, setUnit] = useState(initialCurrency ?? '')
  const [page, setPage] = useState(0)
  const currencies = Array.from(new Set(estimates.flatMap(policy => policy.currency ? [policy.currency] : []))).sort()
  const currency = currencies.includes(unit) ? unit : currencies[0] ?? ''
  const currencyFormat = useMemo(() => currency && new Intl.NumberFormat(locale, { style: 'currency', currency }), [currency, locale])
  const money = (value: number | null | undefined) => value == null || !currencyFormat
    ? '—' : currencyFormat.format(annual ? value * 12 : value)
  const scope = useMemo(() => estimates.filter(policy => policy.currency === currency), [estimates, currency])
  const regionOptions = useMemo(() => Array.from(new Set(scope.flatMap(policy => policy.rows.map(item => item.region)))).sort(), [scope])
  const summary = useMemo(() => costSummary(scope, { policies, regions, search, currency }), [scope, policies, regions, search, currency])
  const categories = costKeys.filter(key => summary.costs[key] !== undefined)
  const entries = summary.entries
  const visiblePolicies = Array.from(new Set(entries.map(entry => entry.policy)))
  const issues = estimates.filter(policy => policy.issue && (!policies.length || policies.includes(policy.id)) &&
    (!policy.currency || policy.currency === currency))
  const pageSize = 25
  const current = Math.min(page, Math.max(0, Math.ceil(entries.length / pageSize) - 1))
  const filterCount = Number(Boolean(search)) + policies.length + regions.length
  function clear() {
    setPolicies([])
    setRegions([])
    setSearch('')
    setPage(0)
  }
  function selectRegion(region: string) {
    setRegions(regions.length === 1 && regions[0] === region ? [] : [region])
    setPage(0)
  }

  if (!estimates.length) return <div className={ops.panel}>
    <div className={ops.empty}>No Azure policies were reported by this appliance.</div>
  </div>

  return <section className={ops.panel} aria-label="Azure backup cost estimates">
    <FilterWorkspace label="Cost prediction filters" activeCount={filterCount} onClear={clear}
      search={<SearchBox label="Search policies, objects or regions" value={search} onChange={value => { setSearch(value); setPage(0) }} />}
      filters={<FilterFields>
        <FilterFacet title="Job or policy" selected={policies} singleLine defaultOpen
          options={scope.map(policy => ({ value: policy.id, label: policy.name, count: policy.rows.length }))}
          onChange={values => { setPolicies(values); setPage(0) }} />
        <FilterFacet title="Region" selected={regions} defaultOpen
          options={regionOptions.map(region => ({ value: region, label: region }))}
          onChange={values => { setRegions(values); setPage(0) }} />
      </FilterFields>}
      actions={<>
        {currencies.length > 1 && <select className={styles.currency} aria-label="Currency" value={currency} onChange={event => { setUnit(event.target.value); clear() }}>
          {currencies.map(code => <option key={code}>{code}</option>)}
        </select>}
        <div className={styles.period} role="group" aria-label="Forecast period">
          <button type="button" aria-pressed={!annual} onClick={() => setAnnual(false)}>Monthly</button>
          <button type="button" aria-pressed={annual} onClick={() => setAnnual(true)}>Annual</button>
        </div>
      </>}>
      {!!issues.length && <details className={styles.excluded} open={!entries.length}>
        <summary><TriangleAlert size={14} /> {formatNumber(issues.length)} {issues.length === 1 ? 'policy' : 'policies'} with limited or unavailable pricing <ChevronDown size={14} /></summary>
        {issues.map(policy => <p key={policy.id}><strong>{policy.name}</strong> · {policy.issue}</p>)}
      </details>}
      {!entries.length ? <div className={ops.empty}>
        {filterCount ? <>No cost estimates match these filters.<Button variant="outline" size="sm" onClick={clear}>Reset filters</Button></>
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
        <div className={ops.tableScroll}>
          <table className={ops.table + ' ' + styles.table}>
            <thead><tr><th>Protected object</th><th>Job or policy</th><th>Region</th>
              {categories.map(key => <th key={key}>{costCategories[key]}</th>)}
              <th>{annual ? 'Annual' : 'Monthly'} total</th></tr></thead>
            <tbody>{entries.slice(current * pageSize, (current + 1) * pageSize).map(({ policy, row }) =>
              <tr key={policy.id + ':' + row.id}>
                <td><Link href={row.objectId ? '/vbazure/objects?object=' + encodeURIComponent(row.objectId)
                  : '/vbazure/objects?q=' + encodeURIComponent(row.name)}>{row.name}</Link><small>{policy.type}</small></td>
                <td><Link href={'/vbazure/jobs?policy=' + encodeURIComponent(policy.id)}>{policy.name}</Link><small>{policy.mode}</small></td>
                <td><button type="button" onClick={() => selectRegion(row.region)}>{row.region}</button></td>
                {categories.map(key => <td key={key}>{money(row.costs[key])}</td>)}
                <td><strong>{money(row.total)}</strong></td>
              </tr>)}</tbody>
          </table>
        </div>
        <Pager page={current} count={entries.length} size={pageSize} onChange={setPage} label="cost estimates" />
      </>}
    </FilterWorkspace>
  </section>
}
