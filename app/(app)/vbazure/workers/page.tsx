// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { DataLoading } from '@/components/ui/data-loading'
import { WorkerInsights } from '@/components/vbazure/worker-insights'

export default function AzureWorkersPage() {
  return <Suspense fallback={<DataLoading status="Loading Azure workers…" />}><WorkerInsights /></Suspense>
}
