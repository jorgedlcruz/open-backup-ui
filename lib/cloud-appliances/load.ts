// Open Backup UI v1.5.0
import { z } from 'zod'
import { readOperationsCollection } from '../operations/load'
import { VbrRecoveryError } from '../recovery/error'
import type { VbrReader } from '../server/vbr-read'
import type { PluginAccess } from '../inventory-catalog/extension-catalog'
import { accountTypes, appliance, providerInfo, type CloudProvider, type CloudApplianceInventory } from './model'

export async function loadAppliances(provider: CloudProvider, source: string, read: VbrReader, access: PluginAccess): Promise<CloudApplianceInventory> {
  const info = providerInfo(provider)
  const extensions = z.object({ data: z.array(z.object({ type: z.string() })) }).parse(await access.send('/private-api/v1/vbrinfo/extensions'))
  const enabled = extensions.data.some(item => item.type === info.extension)
  const setup = new URL('/managed-servers', access.origin)
  setup.searchParams.set('screen', 'plugin/server_public_clouds')
  const result = { provider, source, enabled, setupUrl: setup.href }
  if (!enabled) return { ...result, servers: [], complete: true, accountCount: null }

  // The public list omits cloud appliances. Use the same filtered state query as VBR's Managed Servers screen.
  const servers = readOperationsCollection(async path => {
    const search = new URL(path, access.origin).searchParams
    return access.send('/private-api/v1/backupInfrastructure/managedServers/states', {
      method: 'POST',
      body: {
        pagination: { skip: Number(search.get('skip')), limit: Number(search.get('limit')) },
        sorting: { property: 'name', direction: 'Ascending' },
        filter: { type: 'GroupExpression', operation: 'And', items: [
          { type: 'GroupExpression', operation: 'Or', items: [
            { type: 'PredicateExpression', operation: 'In', property: 'type', value: info.servers[0] },
          ] },
        ] },
      },
    })
  }, '/managed-servers', appliance, 5000, row => JSON.stringify([row.id, row.platformServiceDetails?.tag]))
  // Read counts only. Credentials and account identifiers never enter the response.
  const accounts = Promise.all(accountTypes[provider].map(async type => {
    const query = new URLSearchParams({ typeFilter: type, includeHiddenCreds: 'false', skip: '0', limit: '1' })
    const metadata = await read('/api/v1/cloudCredentials?' + query, '1.3-rev3')
    return z.object({ pagination: z.object({ total: z.number().int().nonnegative() }) }).parse(metadata).pagination.total
  })).then(counts => counts.reduce((a, b) => a + b, 0)).catch(() => null)
  const [list, accountCount] = await Promise.all([servers, accounts])
  if (list.data.some(row => !info.servers.includes(row.type))) throw new VbrRecoveryError('VBR returned appliances for a different provider.', 502)
  return { ...result, servers: list.data, complete: list.complete, accountCount }
}
