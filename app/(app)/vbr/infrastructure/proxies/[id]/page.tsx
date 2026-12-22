// Open Backup UI v1.6.0
import { notFound } from 'next/navigation'
import { ProxyOperations } from '@/components/proxies/proxy-operations'
import { validId } from '@/lib/investigation/model'

import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Proxy Investigation') }
}
export default async function ProxyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!validId(id)) notFound()
  return <ProxyOperations id={id.toLowerCase()} />
}
