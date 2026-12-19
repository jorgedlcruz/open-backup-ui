'use client'
// Open Backup UI v1.6.0

import { Suspense } from 'react'
import Link from 'next/link'
import { ChartNoAxesCombined } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/components/providers/i18n-provider'
import { useSearchParams } from 'next/navigation'
import { Notice } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { AzureHeader } from '@/components/vbazure/azure-header'
import { CostPredictions } from '@/components/vbazure/cost-predictions'
import { useAzureCosts } from '@/components/vbazure/use-costs'
import ops from '@/components/operations/operations.module.css'

function CostView() {
  const { t } = useI18n()
  const query = useSearchParams()
  const region = query.get('region') || ''
  const currency = query.get('currency') || ''
  const { data, loading, error, refresh } = useAzureCosts()
  return <div className={ops.console}>
    <AzureHeader view="costs" asOf={data?.asOf} sourceName={data?.source.name}
      refreshing={loading} onRefresh={refresh} actions={<Button variant="outline" size="sm" asChild>
        <Link href="/vbazure/cost-explorer"><ChartNoAxesCombined />{t('Cost Explorer')}</Link>
      </Button>} />
    {data?.data.warnings?.length ? <Notice>{data.data.warnings.join(' ')} Predictions may be partial.</Notice> : null}
    {error ? <Notice error>{error}</Notice> : data
      ? <CostPredictions key={[data.source.id, region, currency].join('/')} estimates={data.data.estimates}
          initialRegion={region} initialCurrency={currency} />
      : <DataLoading status="Calculating monthly costs for Azure policies…" />}
  </div>
}

export default function AzureCostPage() {
  return <Suspense fallback={<DataLoading status="Loading cost predictions…" />}><CostView /></Suspense>
}
