// Open Backup UI v1.6.0
import { notFound } from 'next/navigation'
import { ServerOperations } from '@/components/managed-servers/server-operations'
import { validId } from '@/lib/investigation/model'

import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Managed Server Investigation') }
}
export default async function ManagedServerPage({ params,searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{service?:string|string[]}> }) {
  const { id } = await params
  if (!validId(id)) notFound()
  const {service}=await searchParams
  if(service && (typeof service!=='string' || service.length>2048)) notFound()
  return <ServerOperations id={id.toLowerCase()} service={typeof service==='string'?service:undefined} />
}
