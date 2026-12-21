'use client'
// Open Backup UI v1.6.0

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { ChartNoAxesCombined, ChevronDown, TriangleAlert } from 'lucide-react'
import { Pager, SearchBox } from '@/components/investigation/shared'
import { matchingPredictions } from '@/lib/vbazure/cost-atlas'
import type { AtlasComparison } from '@/lib/vbazure/cost-comparison'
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

export function CostPredictions({ estimates, filters, annual, comparison, selectRegion, clear }: {
  estimates: AzureCostPolicy[]; filters: CostFilters; annual: boolean
  comparison?: AtlasComparison
  selectRegion: (region: string) => void; clear: () => void
}) {
  const { t, locale, formatNumber } = useI18n()
  const { currency, regions, search, policies } = filters
  const currencyFormat = useMemo(() => currency && new Intl.NumberFormat(locale, { style: 'currency', currency }), [currency, locale])
  const money = (value: number | null | undefined) => value == null || !currencyFormat
    ? '—' : currencyFormat.format(annual ? value * 12 : value)
  const summary = useMemo(() => costSummary(matchingPredictions(estimates, search), { ...filters, search: '' }), [estimates, filters, search])
  const categories = costKeys.filter(key => summary.costs[key] !== undefined)
  const entries = summary.entries
  const issues = estimates.filter(policy => policy.issue && (!policies.length || policies.includes(policy.id)) &&
    (!policy.currency || policy.currency === currency))
  const filterCount = Number(Boolean(search)) + policies.length + regions.length
  const hasHistory = !!comparison?.regions.size
  if (!estimates.length && !hasHistory) return <div className={ops.empty}>{t('No policies found.')}</div>

  return <>
    {!!issues.length && <details className={styles.excluded} open={!entries.length}>
      <summary><TriangleAlert size={14} /> {t('Pricing unavailable or incomplete')} · {formatNumber(issues.length)} <ChevronDown size={14} /></summary>
      {issues.map(({ id, name, issue }) => {
        const status = issue?.match(/^The appliance could not estimate this policy \(HTTP (\d{3})\)\.$/)?.[1]
        return <p key={id}><strong>{name}</strong> · {status
          ? t('The appliance could not estimate this policy (HTTP {status}).', { status }) : issue && t(issue)}</p>
      })}
    </details>}
    {!entries.length && !hasHistory ? <div className={ops.empty}>
      {filterCount ? <>{t('No matching prices')}<Button variant="outline" size="sm" onClick={clear}>{t('Clear filters')}</Button></>
        : t('No priced objects.')}
    </div> : <>
      <div className={styles.hero}>
        <CostMap regions={summary.regions} selected={regions} money={money} onSelect={selectRegion}
          annual={annual} currency={currency} comparison={comparison} />
        <div className={styles.breakdown}>
          <h2><ChartNoAxesCombined size={17} /> {t(annual ? 'Annual estimate' : 'Monthly estimate')}</h2>
          <div className={styles.amount}><strong>{money(summary.total)}</strong><span>{currency}</span></div>
          <p>{entries.length ? <>{t('Objects')} · {formatNumber(summary.objectCount)} · {t('Policies')} · {formatNumber(summary.policyCount)}</> : t('No matching prices')}</p>
          {!!summary.total && <div className={styles.bar} aria-hidden="true">
            {categories.map(key => (summary.costs[key] ?? 0) > 0 && <span key={key}
              style={{ flexGrow: summary.costs[key] ?? 0, backgroundColor: colors[key] }} />)}
          </div>}
          <dl>{categories.map(key => <div key={key}>
            <dt><i style={{ backgroundColor: colors[key] }} />{t(costCategories[key])}</dt>
            <dd>{money(summary.costs[key])}</dd>
          </div>)}</dl>
          {!!summary.unknown && <p className={styles.warning}>{t('Unpriced objects')} · {formatNumber(summary.unknown)}</p>}
        </div>
      </div>
      {!!entries.length && <ObjectPrices key={JSON.stringify(filters)} entries={entries} categories={categories} annual={annual}
        money={money} selectRegion={selectRegion} />}
    </>}
  </>
}

function ObjectPrices({ entries, categories, annual, money, selectRegion }: {
  entries: ReturnType<typeof costSummary>['entries']; categories: CostCategory[]; annual: boolean
  money: (value: number | null | undefined) => string; selectRegion: (region: string) => void
}) {
  const {t,formatNumber,locale}=useI18n()
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const query = search.trim().toLocaleLowerCase(locale)
  const matching = entries.filter(({ row }) => row.name.toLocaleLowerCase(locale).includes(query))
  const pageSize = 25
  const current = Math.min(page, Math.max(0, Math.ceil(matching.length / pageSize) - 1))
  return <details className={styles.objects}>
    <summary>{t('Estimates by object')} <span>{formatNumber(entries.length)}</span><ChevronDown size={14} /></summary>
    <div className={styles.search}><SearchBox label="Search protected objects" value={search} onChange={value => { setSearch(value); setPage(0) }} /></div>
    {matching.length ? <>
      <div className={ops.tableScroll}>
        <table className={ops.table + ' ' + styles.table}>
          <thead><tr><th>{t('Protected object')}</th><th>{t('Job or policy')}</th><th>{t('Region')}</th>
            {categories.map(key => <th key={key}>{t(costCategories[key])}</th>)}
            <th>{t(annual ? 'Annual estimate' : 'Monthly estimate')}</th></tr></thead>
          <tbody>{matching.slice(current * pageSize, (current + 1) * pageSize).map(({ policy, row }) =>
            <tr key={policy.id + ':' + row.id}>
              <td><Link href={hrefFor('objects',row.objectId ? {object:row.objectId} : {q:row.name})}>{row.name}</Link><small>{t(policy.type)}</small></td>
              <td><Link href={hrefFor('jobs',{policy:policy.id})}>{policy.name}</Link><small>{t(policy.mode)}</small></td>
              <td><button type="button" onClick={() => selectRegion(row.region)}>{row.region === 'Unassigned' ? t('Unassigned') : row.region}</button></td>
              {categories.map(key => <td key={key}>{money(row.costs[key])}</td>)}
              <td><strong>{money(row.total)}</strong></td>
            </tr>)}</tbody>
        </table>
      </div>
      <Pager page={current} count={matching.length} size={pageSize} onChange={setPage} label="object estimates" />
    </> : <div className={ops.empty}>{t('No matching results')}</div>}
  </details>
}
