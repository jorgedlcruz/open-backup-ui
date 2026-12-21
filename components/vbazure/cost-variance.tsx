'use client'
// Open Backup UI v1.6.0
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ArrowUpRight, Wallet } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEvidence } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import type { SpendResponse } from '@/lib/vbazure/azure-access'
import type { CostVariance } from '@/lib/vbazure/cost-variance'
import type { BackupSpend } from '@/lib/vbazure/backup-spend'
import cost from './cost.module.css'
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

type MatchOptions={includeNames:boolean;setIncludeNames:(value:boolean)=>void}

function BackupBreakdown({report,includeNames,setIncludeNames}:{report:BackupSpend}&MatchOptions) {
  const {locale,t,formatDate,formatNumber}=useI18n()
  const approximate=includeNames && !!report.withNames
  const view=(includeNames && report.withNames) || report.matched
  const money=new Intl.NumberFormat(locale,{style:'currency',currency:view.currency})
  const price=(n?:number|null)=>n==null?'—':money.format(n)
  const date=(day:string)=>formatDate(day,{month:'short',day:'numeric',timeZone:'UTC'})
  const period=view.window
  const kinds=['snapshot','repository','worker'] as const
  const labels={snapshot:t('Snapshots'),repository:t('Repository'),worker:t('Workers'),appliance:t('Backup appliance VM')}
  const maximum=Math.max(0,...view.groups.map(group=>group.total??0))
  const otherBills=view.billed.filter(item=>item.currency!==view.currency)
  const comparison=period && !('reason' in period)?period:null
  const range=comparison && (comparison.start===comparison.end?date(comparison.start):
    date(comparison.start)+' – '+date(comparison.end))
  return <>
    {!report.detailed ? <p role="status">{t('Azure did not return resource-level charges.')}</p>
      : report.partial ? <p role="status">{t('Some backup resources could not be checked.')}</p> : null}
    {!report.groups.length ? <p>{t('No backup resources found in this billing scope.')}</p> : <>
      <div className={styles.figures}>
        <div>
          <span>{t('Month to date')} · {view.currency}</span>
          <strong>{approximate?'≈ ':''}{price(view.total)}</strong>
          <small>{view.latest?t('Through {date}',{date:date(view.latest)}):t('No matching charges yet.')}
            {otherBills.map(item=><span key={item.currency}> · {new Intl.NumberFormat(locale,{style:'currency',currency:item.currency}).format(item.amount)}</span>)}
          </small>
        </div>
        {comparison ? <>
          <div>
            <span>{t('Forecast for matched days')}</span>
            <strong>{price(comparison.estimate)}</strong>
            <small>{range} · {formatNumber(comparison.matchedDays,{style:'unit',unit:'day',unitDisplay:'long'})}</small>
          </div>
          <div>
            <span>{t('Actual costs for matched days')}</span>
            <strong>{approximate?'≈ ':''}{price(comparison.actual)}</strong>
            <small>{range} · {t('Matched charges')}</small>
          </div>
        </> : period && 'reason' in period && <p>{period.reason==='currency' ?
          t('Azure did not return costs in the forecast currency.'):t('No matching dates yet.')}</p>}
        {view.appliance!=null && <div>
          <span>{t('Backup appliance VM')}</span>
          <strong>{price(view.appliance)}</strong>
          <small>{t('The appliance VM is excluded from the backup totals.')}</small>
        </div>}
      </div>
      <div className={styles.groupHead}>
        <h3>{t('Discovered resource groups')} <span>{formatNumber(report.groups.length)}</span></h3>
        {report.withNames && <label>
          <input type="checkbox" checked={includeNames} onChange={e=>setIncludeNames(e.target.checked)}/>
          {t('Include name matches')} <b>{price(report.namedAmount)}</b>
        </label>}
      </div>
      <div className={styles.groupTable}>
        <table aria-label={t('Discovered resource groups')}>
          <thead><tr>
            <th scope="col">{t('Resource group')}</th>
            {kinds.map(key=><th scope="col" key={key}><i className={styles[key]}/>{labels[key]}</th>)}
            <th scope="col">{t('Total')} · {view.currency}</th>
          </tr></thead>
          <tbody>{report.groups.map((group,index)=>{
            const row=view.groups[index]
            return <tr key={index}>
              <th scope="row"><bdi>{group.name}</bdi>
                <small><bdi>{group.subscription}</bdi> · {group.kinds.map(k=>labels[k]).join(' · ')}</small>
              </th>
              {kinds.map(key=><td key={key}>{price(row[key])}</td>)}
              <td><b>{price(row.total)}</b>
                <div className={styles.stack} aria-hidden="true">{kinds.map(key=>
                  <i key={key} className={styles[key]} style={{width:(maximum?Math.max(0,row[key]??0)/maximum*100:0)+'%'}}/>)}</div>
              </td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <div className={styles.notes}>
        {report.groups.some(g=>g.kinds.includes('repository')) && <p>{t('Repository costs include the entire storage account.')}</p>}
        {report.withNames && <p>{t('Some resources may have been removed. Matches by name are approximate.')}</p>}
      </div>
    </>}
  </>
}

function SpendReport({data,forecastCurrency,...options}:{data:SpendResponse;forecastCurrency?:string}&MatchOptions) {
  const {locale,t,formatNumber}=useI18n()
  const backup=data.backup
  const [showBilling,setShowBilling]=useState(!backup?.groups.length || backup.confirmed || !backup.detailed)
  const billing=showBilling || !backup
  const comparisons=data.usdComparison && (forecastCurrency??'USD')==='USD'?[data.usdComparison]:data.comparisons
  return <>
    {backup && <div className={styles.controls}>
      <div className={cost.period} role="group" aria-label={t('Azure spend')}>
        <button type="button" aria-pressed={!billing} onClick={()=>setShowBilling(false)}>{t('Backup resources')}</button>
        <button type="button" aria-pressed={billing} onClick={()=>setShowBilling(true)}>{t('Billing scope')}</button>
      </div>
      <span>{t('All policies and regions')}</span>
    </div>}
    {!billing ? <BackupBreakdown report={backup} {...options}/> : <>
      {comparisons?.length ? comparisons.map(row=><Variance key={row.currency} row={row}/>) :
        <p>{t('No charges reported yet.')}</p>}
      <details><summary>{t('Billing scope')} · {t('{count} selected',{count:formatNumber(data.scopes?.length ?? 0)})}</summary>
        {data.scopes?.map(({name,groups,totals},i)=><div className={styles.scope} key={i}>
          <span><bdi>{name}</bdi> · {groups.length?groups.join(', '):t('Entire subscription')}</span>
          <b>{totals.map(item=>new Intl.NumberFormat(locale,{style:'currency',currency:item.currency,currencyDisplay:'code'}).format(item.amount)).join(' · ')||t('No data')}</b>
        </div>)}
      </details>
    </>}
  </>
}

// One billing request drives the map, spend panel and timeline. Filtering is local.
export function useAzureSpend(source:string|undefined,revision:number) {
  const [names,setNames]=useState<string>()
  const [retry,setRetry]=useState({revision:-1,attempt:0})
  // Automatic retries can share a successful refresh from another open tab.
  const force=revision>0 && retry.revision!==revision
  const load=useCallback(async(signal:AbortSignal)=>source ? applicationRequest<SpendResponse>(
    '/api/vbazure/actual-costs?source='+encodeURIComponent(source)+(force?'&refresh=1':''),{signal}) : null,[source,force])
  const {data,error,loading}=useEvidence(load,revision+retry.attempt)
  const current=!error && data?.source===source ? data : null
  const retryAt=current?.retryAt
  useEffect(()=>{
    if(!retryAt || loading) return
    const delay=Math.max(5000,Math.min(Date.parse(retryAt)-Date.now()+500,2_147_483_647))
    const timer=setTimeout(()=>setRetry(previous=>({revision,attempt:previous.attempt+1})),delay)
    return ()=>clearTimeout(timer)
  },[retryAt,loading,revision])
  const ready=current?.status==='ready' ? current : null
  const includeNames=!!source && names===source && !!ready?.backup?.withNames
  const setIncludeNames=(enabled:boolean)=>setNames(enabled?source:undefined)
  const view=includeNames?ready?.backup?.withNames:ready?.backup?.matched
  return {current,error,ready,loading,retryAt,includeNames,setIncludeNames,view}
}

export function ActualSpend({spend,forecastCurrency}:{spend:ReturnType<typeof useAzureSpend>;forecastCurrency:string}) {
  const {t,formatDate}=useI18n()
  const {current,error,ready,loading,retryAt,includeNames,setIncludeNames}=spend
  return <section className={styles.spend} aria-label={t('Azure spend')}>
    <header><h2><Wallet size={17}/>{t('Azure spend')}</h2>
      <Link href="/settings/data-sources/azure">{current?.status==='disconnected'?t('Set up Azure access'):t('Azure access')}<ArrowUpRight size={14}/></Link>
    </header>
    {retryAt && <p role="status">
      {t('Azure is limiting billing requests. Retrying at {time}.',{time:formatDate(retryAt,{timeStyle:'medium'})})}
      {current?.asOf && <> {t('Showing costs from {time}.',{time:formatDate(current.asOf,{dateStyle:'medium',timeStyle:'short'})})}</>}
    </p>}
    {error ? <p role="alert">{azureMessage(t, error)}</p> : ready ?
      <SpendReport key={ready.source} data={ready} forecastCurrency={forecastCurrency} includeNames={includeNames} setIncludeNames={setIncludeNames}/>
      : retryAt ? null : loading ? <p>{t('Checking Azure billing access…')}</p> :
      <p>{current?.status==='disabled'?t('Enable cost reporting in Azure access.'):t('Connect Azure Cost Management to view actual costs.')}</p>}
  </section>
}
