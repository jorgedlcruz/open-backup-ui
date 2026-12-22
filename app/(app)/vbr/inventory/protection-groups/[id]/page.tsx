// Open Backup UI v1.6.0
import { notFound } from 'next/navigation'
import { ProtectionOperations } from '@/components/protection-groups/protection-operations'
import { validId } from '@/lib/investigation/model'

import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Protection group investigation') }
}
export default async function ProtectionGroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!validId(id)) notFound()
  return <ProtectionOperations key={id.toLowerCase()} id={id.toLowerCase()} />
}
