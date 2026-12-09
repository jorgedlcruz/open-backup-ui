// Open Backup UI v1.5.0
import { managedPlatform } from '@/lib/inventory-catalog/platforms'
import { ServerOperations } from '@/components/managed-servers/server-operations'

export const metadata = { title: 'Managed Servers', description: 'Managed-server availability, updates, and assigned roles.' }
export default async function ManagedServersPage({ searchParams }: { searchParams: Promise<{platform?:string}> }) {
  const { platform } = await searchParams
  const type = managedPlatform(platform) || 'all'
  return <ServerOperations key={type} initialType={type} />
}
