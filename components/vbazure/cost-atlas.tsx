'use client'
// Open Backup UI v1.6.0
import { useMemo, useState } from 'react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useSearchParams } from 'next/navigation'
import { Notice, SearchBox } from '@/components/investigation/shared'
import { FilterFacet } from '@/components/operations/filter-facet'
import { FilterFields } from '@/components/operations/filter-fields'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { DataLoading } from '@/components/ui/data-loading'
import { atlasScope } from '@/lib/vbazure/cost-atlas'
import { AzureHeader } from './azure-header'
import { CostPredictions } from './cost-predictions'
import { ActualSpend } from './cost-variance'
import { CostOptimization } from './cost-optimization'
import { PredictionHistory, historyRanges } from './cost-explorer'
import { updateQuery } from './inventory-table'
import { useAzureCosts, useCostHistory } from './use-costs'
import ops from '@/components/operations/operations.module.css'
import styles from './cost.module.css'

const reset = { q: null, policy: null, region: null }
const clear = () => updateQuery(reset)

export function CostAtlas() {
  const {t} = useI18n()
  const params = useSearchParams()
  const range = Number(params.get('days'))
  const days = historyRanges.includes(range) ? range : 30
  const [annual, setAnnual] = useState(false)
  const [revision,setRevision]=useState(0)
  const predictions = useAzureCosts()
  const history = useCostHistory(days)
  // Load both panels independently, but never compare different appliances
  // if the operator changes the active connection during a refresh.
  const live = predictions.error ? null : predictions.data
  const mismatch = live && history.data && live.source.id !== history.data.source.id
  const saved = !history.error && !mismatch && history.data?.days === days ? history.data : undefined
  const { filters, currencies, policies, regions } = useMemo(() =>
    atlasScope(live?.data.estimates ?? [], saved, params), [live, saved, params])
  const filterCount = Number(!!filters.search) + filters.policies.length + filters.regions.length
  const source = live?.source ?? saved?.source

  return <div className={ops.console}>
    <AzureHeader view="costs" sourceName={source?.name} asOf={live?.asOf ?? saved?.asOf}
      refreshing={predictions.loading || history.loading} onRefresh={() => { predictions.refresh(); history.refresh(); setRevision(n=>n+1) }} />
    {live?.data.warnings?.length ? <Notice>{t('Partial estimate')}</Notice> : null}
    <section key={source?.id} className={ops.panel} aria-label="Cost Atlas">
      <FilterWorkspace label="Cost Atlas filters" activeCount={filterCount} onClear={clear}
        search={<SearchBox label="Search policies or regions" value={filters.search} onChange={q => updateQuery({ q }, true)} />}
        filters={<FilterFields>
          <FilterFacet title="Job or policy" selected={filters.policies} singleLine defaultOpen
            options={policies} onChange={policy => updateQuery({ policy })} />
          <FilterFacet title="Region" selected={filters.regions} defaultOpen
            options={regions} onChange={region => updateQuery({ region })} />
        </FilterFields>}
        actions={<>
          {currencies.length > 1 && <select className={styles.currency} aria-label={t('Currency')} value={filters.currency}
            onChange={event => updateQuery({ ...reset, currency: event.target.value })}>
            {currencies.map(code => <option key={code}>{code}</option>)}
          </select>}
          <div className={styles.forecast}>{t('Forecast')}
            <div className={styles.period} role="group" aria-label={t('Forecast period')}>
              <button type="button" aria-pressed={!annual} onClick={() => setAnnual(false)}>{t('Monthly')}</button>
              <button type="button" aria-pressed={annual} onClick={() => setAnnual(true)}>{t('Annual')}</button>
            </div>
          </div>
        </>}>
        {predictions.error ? <Notice error>{predictions.error}</Notice> : live
          ? <CostPredictions estimates={live.data.estimates} filters={filters} annual={annual} clear={clear}
            selectRegion={region => updateQuery({ region: filters.regions.length === 1 && filters.regions[0] === region ? null : region })} />
          : <DataLoading status={t('Loading estimates…')} />}
        {saved?.warning && <Notice>{t(saved.warning)}</Notice>}
        {source && !mismatch && <ActualSpend source={source.id} revision={revision} forecastCurrency={filters.currency}/>}
        {live && <CostOptimization estimates={live.data.estimates} filters={filters}/>}
        {history.error ? <Notice error>{history.error}</Notice> : mismatch
          ? <Notice>{t('Azure connection changed. Refresh Cost Atlas.')}</Notice> : saved
          ? <PredictionHistory data={saved} filters={filters} clear={clear} changeDays={n => updateQuery({ days: String(n) })} />
          : <DataLoading status={t('Loading estimates…')} />}
      </FilterWorkspace>
    </section>
  </div>
}
