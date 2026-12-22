// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { DataLoading } from '@/components/ui/data-loading'
import { PolicyTemplates } from '@/components/vbazure/policy-templates'

export default function Page() {
  return <Suspense fallback={<DataLoading compact />}><PolicyTemplates kind="storage"/></Suspense>
}
