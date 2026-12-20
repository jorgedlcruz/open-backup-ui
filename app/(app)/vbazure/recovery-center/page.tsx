// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { DataLoading } from '@/components/ui/data-loading'
import { RecoverySessions } from '@/components/vbazure/recovery-sessions'

export default function Page() {
  return <Suspense fallback={<DataLoading compact />}><RecoverySessions /></Suspense>
}
