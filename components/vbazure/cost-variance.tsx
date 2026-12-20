'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useCallback } from 'react'
import { ArrowUpRight, Wallet } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEvidence } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import type { SpendResponse } from '@/lib/vbazure/azure-access'
import type { CostVariance } from '@/lib/vbazure/cost-variance'
import styles from './cost-variance.module.css'

const reasons={
  subscription:'Subscription totals include unrelated charges. Choose dedicated backup groups to compare.',
  empty:'Azure has not reported any charges for this scope yet.',
  currency:'The billing and prediction currencies need to match. Currencies are kept separate.',
  'no-overlap':'Waiting for a completed day with both charges and a saved forecast.',
  unconfirmed:'Confirm the backup resource groups in Azure access to enable the comparison.',
  partial:'Some subscriptions have no reported charges. Comparison is paused.',
}
function Variance({row}:{row:CostVariance}) {
  const {locale}=useI18n()
  const money=new Intl.NumberFormat(locale,{style:'currency',currency:row.currency})
  const price=(value:number|null)=>value===null?'—':money.format(value)
  return <div className={styles.row}>
    <div><span>Reported this month · {row.currency}</span><strong>{price(row.total)}</strong>
      <small>{row.latest?'Through '+row.latest:'No reported dates'}</small></div>
    {row.reason ? <p>{reasons[row.reason]}</p> : <>
      <div><span>Forecast for matched days</span><strong>{price(row.estimate)}</strong>
        <small>{row.matchedDays} completed {row.matchedDays===1?'day':'days'}</small></div>
      <div><span>Actual for matched days</span><strong>{price(row.actual)}</strong>
        <small>Pre-tax charges</small></div>
      <div><span>Cost variance</span><strong data-over={(row.delta ?? 0)>0}>
        {(row.delta ?? 0)>0?'+':''}{price(row.delta)}</strong>
        <small>{row.ratio==null?'No percentage baseline':new Intl.NumberFormat(locale,{style:'percent',maximumFractionDigits:1,signDisplay:'exceptZero'}).format(row.ratio)+' vs forecast'}</small></div>
    </>}
  </div>
}

export function ActualSpend({source,revision}:{source:string;revision:number}) {
  const {locale}=useI18n()
  const load=useCallback((signal:AbortSignal)=>applicationRequest<SpendResponse>(
    '/api/vbazure/actual-costs?source='+encodeURIComponent(source)+(revision?'&refresh=1':''),{signal}),[source,revision])
  const {data,error,loading}=useEvidence(load,revision)
  const ready=!error && data?.source===source && data.status==='ready'
  return <section className={styles.spend} aria-label="Actual Azure costs">
    <header><h2><Wallet size={17}/>Azure spend<span>Month to date</span></h2>
      <Link href="/settings/data-sources/azure">{ready?'Manage Azure access':'Set up Azure access'}<ArrowUpRight size={14}/></Link>
    </header>
    {error ? <p role="alert">{error}</p> : ready ? <>
      <p>Billing uses the subscriptions and groups below, independently of map filters. Recent charges may still change.</p>
      {data.comparisons?.length ? data.comparisons.map(row=><Variance key={row.currency} row={row}/>) :
        <p>Azure has not reported charges for this scope yet.</p>}
      <details><summary>Billing scope and calculation · {data.scopes?.length} selected</summary>
        {data.scopes?.map(({name,groups,totals},i)=><div className={styles.scope} key={i}>
          <span><bdi>{name}</bdi> · {groups.length?groups.join(', '):'Entire subscription'}</span>
          <b>{totals.map(t=>new Intl.NumberFormat(locale,{style:'currency',currency:t.currency,currencyDisplay:'code'}).format(t.amount)).join(' · ')||'No data'}</b>
        </div>)}
        <p>For each completed UTC day with matching data, we divide that day’s monthly forecast by the number of days in the month. Variance is actual spend minus those daily estimates. Charges can include shared services within the selected groups.</p>
      </details>
    </> : loading ? <p>Checking Azure billing access…</p> :
      <p>Connect Azure Cost Management to see reported charges and compare dedicated backup costs with saved forecasts.</p>}
  </section>
}
