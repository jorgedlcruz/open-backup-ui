// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { DataLoading } from '@/components/ui/data-loading'
import { AzureRecovery } from '@/components/vbazure/restore-wizard'

export default function Page() {
  return <Suspense fallback={<DataLoading compact/>}><AzureRecovery/></Suspense>
}
