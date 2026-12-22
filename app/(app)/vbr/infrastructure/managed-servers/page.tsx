// Open Backup UI v1.6.0
import { managedPlatform } from '@/lib/inventory-catalog/platforms'
import { ServerOperations } from '@/components/managed-servers/server-operations'

import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Managed Servers'), description: t('Managed-server availability, updates, and assigned roles.') }
}
export default async function ManagedServersPage({ searchParams }: { searchParams: Promise<{platform?:string}> }) {
  const { platform } = await searchParams
  const type = managedPlatform(platform) || 'all'
  return <ServerOperations key={type} initialType={type} />
}
