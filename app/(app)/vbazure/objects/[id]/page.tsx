// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { DataLoading } from '@/components/ui/data-loading'
import { ProtectedObject } from '@/components/vbazure/object-detail'
import { objectIdFromRoute } from '@/lib/vbazure/links'

export default async function ObjectPage({params}:{params:Promise<{id:string}>}) {
  const id = objectIdFromRoute((await params).id)
  return <Suspense fallback={<DataLoading compact />}><ProtectedObject key={id} id={id}/></Suspense>
}
