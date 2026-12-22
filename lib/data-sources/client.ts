// Open Backup UI v1.6.0
import type { DataSource, PlatformType } from '../context/data-sources-context'
import { applicationRequest } from '../api/application-request'

const platforms = new Set(['vbr', 'vb365', 'vbazure', 'vro', 'veeam-one', 'one', 'kasten'])
export function clientSources(value: unknown, cached = false): DataSource[] {
  if (!Array.isArray(value)) throw new Error('The application did not return a data-source inventory. Please retry.')
  const rows = value.map(row => {
    if (!row || typeof row.id !== 'string' || typeof row.name !== 'string' || typeof row.url !== 'string' || !platforms.has(row.type)) {
      throw new Error('The application returned an invalid data source. Please retry.')
    }
    return {
      id: row.id, name: row.name, url: row.url, type: row.type as PlatformType,
      // The catalog identifies the selected source, not just its platform.
      isAuthenticated: !cached && row.isAuthenticated === true,
      hasCredentials: !cached && row.hasCredentials === true,
      ...(!cached && row.type === 'vbr' && row.authMethod === 'application' ? { authMethod: 'application' as const } : {}),
      ...(!cached && (row.managed === 'saved' || row.managed === 'environment') ? { managed: row.managed as 'saved' | 'environment' } : {}),
    }
  })
  if (!cached) return rows
  // Browser caches from older releases may contain more than one saved VBR.
  const primary = rows.find(row => row.type === 'vbr')
  return rows.filter(row => row.type !== 'vbr' || row === primary)
}

export async function loadClientSources(signal?: AbortSignal): Promise<DataSource[]> {
  return clientSources(await applicationRequest<unknown>('/api/config/sources', { signal }))
}
