// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { DataLoading } from '@/components/ui/data-loading'
import { SlaRadar } from '@/components/vbazure/sla-radar'

export default function AzureSlaPage() {
  return <Suspense fallback={<DataLoading status="Loading SLA Radar…" />}><SlaRadar /></Suspense>
}
