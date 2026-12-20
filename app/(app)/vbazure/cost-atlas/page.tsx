// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { DataLoading } from '@/components/ui/data-loading'
import { CostAtlas } from '@/components/vbazure/cost-atlas'

export default function AzureCostAtlasPage() {
  return <Suspense fallback={<DataLoading status="Loading Cost Atlas…" />}><CostAtlas /></Suspense>
}
