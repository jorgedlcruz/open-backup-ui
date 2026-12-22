// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { DataLoading } from '@/components/ui/data-loading'
import { RecoveryReadiness } from '@/components/vbazure/recovery-readiness'

export default function Page() {
  return <Suspense fallback={<DataLoading compact />}><RecoveryReadiness /></Suspense>
}
