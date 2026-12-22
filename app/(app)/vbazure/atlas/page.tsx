// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { DataLoading } from '@/components/ui/data-loading'
import { AzureAtlas } from '@/components/vbazure/atlas'

export default function AzureAtlasPage() {
  return <Suspense fallback={<DataLoading compact />}><AzureAtlas /></Suspense>
}
