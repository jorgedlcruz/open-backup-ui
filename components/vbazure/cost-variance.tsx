'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ArrowUpRight, Wallet } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEvidence } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import type { SpendResponse } from '@/lib/vbazure/azure-access'
import type { CostVariance } from '@/lib/vbazure/cost-variance'
import styles from './cost-variance.module.css'

function Variance({row}:{row:CostVariance}) {
  const {locale,t,formatNumber,formatDate}=useI18n()
  const reasons={
    subscription:t('Choose dedicated backup resource groups to compare costs.'),
    empty:t('No charges reported yet.'),
    currency:t('Currencies differ.'),
    'no-overlap':t('No matching dates yet.'),
    unconfirmed:t('Confirm the backup groups in Azure access.'),
    partial:t('Missing charges for some subscriptions.'),
  }
  const money=new Intl.NumberFormat(locale,{style:'currency',currency:row.currency})
  const price=(value:number|null)=>value===null?'—':money.format(value)
  return <div className={styles.row}>
    <div><span>{t('Month to date')} · {row.currency}</span><strong>{price(row.total)}</strong>
      <small>{row.latest?t('Through {date}',{date:formatDate(row.latest,{dateStyle:'medium',timeZone:'UTC'})}):t('Date not reported')}</small></div>
    {row.reason ? <p>{reasons[row.reason]}</p> : <>
      <div><span>{t('Forecast for matched days')}</span><strong>{price(row.estimate)}</strong>
        <small>{formatNumber(row.matchedDays,{style:'unit',unit:'day',unitDisplay:'long'})}</small></div>
      <div><span>{t('Actual costs for matched days')}</span><strong>{price(row.actual)}</strong>
        <small>{t('Pre-tax charges')}</small></div>
      <div><span>{t('Cost variance')}</span><strong data-over={(row.delta ?? 0)>0}>
        {(row.delta ?? 0)>0?'+':''}{price(row.delta)}</strong>
        <small>{row.ratio==null?'—':formatNumber(row.ratio,{style:'percent',maximumFractionDigits:1,signDisplay:'exceptZero'})}</small></div>
    </>}
  </div>
}

export function ActualSpend({source,revision}:{source:string;revision:number}) {
  const {locale,t,formatNumber,formatDate}=useI18n()
  const [retry,setRetry]=useState({revision:-1,attempt:0})
  // Automatic retries can share a successful refresh from another open tab.
  const force=revision>0 && retry.revision!==revision
  const load=useCallback((signal:AbortSignal)=>applicationRequest<SpendResponse>(
    '/api/vbazure/actual-costs?source='+encodeURIComponent(source)+(force?'&refresh=1':''),{signal}),[source,force])
  const {data,error,loading}=useEvidence(load,revision+retry.attempt)
  const current=!error && data?.source===source ? data : null
  const retryAt=current?.retryAt
  useEffect(()=>{
    if(!retryAt || loading) return
    const delay=Math.max(5000,Math.min(Date.parse(retryAt)-Date.now()+500,2_147_483_647))
    const timer=setTimeout(()=>setRetry(previous=>({revision,attempt:previous.attempt+1})),delay)
    return ()=>clearTimeout(timer)
  },[retryAt,loading,revision])
  const ready=!error && data?.source===source && data.status==='ready'
  return <section className={styles.spend} aria-label={t('Azure spend')}>
    <header><h2><Wallet size={17}/>{t('Azure spend')}</h2>
      <Link href="/settings/data-sources/azure">{current?.status==='disconnected'?t('Set up Azure access'):t('Azure access')}<ArrowUpRight size={14}/></Link>
    </header>
    {retryAt && <p role="status">
      {t('Azure is limiting billing requests. Retrying at {time}.',{time:formatDate(retryAt,{timeStyle:'medium'})})}
      {current?.asOf && <> {t('Showing costs from {time}.',{time:formatDate(current.asOf,{dateStyle:'medium',timeStyle:'short'})})}</>}
    </p>}
    {error ? <p role="alert">{t(error)}</p> : ready ? <>
      {data.comparisons?.length ? data.comparisons.map(row=><Variance key={row.currency} row={row}/>) :
        <p>{t('No charges reported yet.')}</p>}
      <details><summary>{t('Billing scope')} · {t('{count} selected',{count:formatNumber(data.scopes?.length ?? 0)})}</summary>
        {data.scopes?.map(({name,groups,totals},i)=><div className={styles.scope} key={i}>
          <span><bdi>{name}</bdi> · {groups.length?groups.join(', '):t('Entire subscription')}</span>
          <b>{totals.map(item=>new Intl.NumberFormat(locale,{style:'currency',currency:item.currency,currencyDisplay:'code'}).format(item.amount)).join(' · ')||t('No data')}</b>
        </div>)}
      </details>
    </> : retryAt ? null : loading ? <p>{t('Checking Azure billing access…')}</p> :
      <p>{data?.status==='disabled'?t('Enable cost reporting in Azure access.'):t('Connect Azure Cost Management to view actual costs.')}</p>}
  </section>
}
