// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { DataLoading } from '@/components/ui/data-loading'
import { InventoryConsole } from '@/components/vbazure/inventory-console'

export default function Page() {
  return <Suspense fallback={<DataLoading compact />}><InventoryConsole view="sessions" /></Suspense>
}
