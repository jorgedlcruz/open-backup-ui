// Open Backup UI v1.4.0
import { z } from 'zod'
import type { VbrReader } from '../server/vbr-read'
import type { RecoverySend } from '../server/vbr-recovery'
import { pluginPlatforms } from '../inventory-catalog/platforms'
import { readOperationsCollection } from '../operations/load'
import { TopologyRequestError } from '../topology/load'
import { type LegacyReadRevision, revisionForBuild, type Evidence } from '../investigation/model'
import { serverIdentity,serverSchema, proxyConfigSchema, proxyStateSchema, repositoryRolesSchema, repositoryRoleStateSchema, mountRoleSchema, type ServerInventory } from './model'

export async function loadServerInventory(raw: VbrReader, sourceName: string, now = new Date(), webRead?: RecoverySend): Promise<ServerInventory> {
  const warnings: string[] = []
  let revision: LegacyReadRevision = '1.3-rev1'
  try { revision = revisionForBuild(z.object({ buildVersion: z.string() }).parse(await raw('/api/v1/serverInfo')).buildVersion) }
  catch (error) {
    if (error instanceof TopologyRequestError && error.status === 401) throw error
    warnings.push('Server version unavailable. Using API 1.3-rev1; newer update and role settings may not be returned.')
  }
  const read = (path: string) => raw(path, revision)
  async function optional<T>(label: string, work: Promise<Evidence<T>>): Promise<Evidence<T>> {
    try {
      const result = await work
      if (!result.complete) warnings.push(`${label}: partial collection. Counts describe loaded records only.`)
      return result
    } catch (error) {
      if (error instanceof TopologyRequestError && error.status === 401) throw error
      const reason = error instanceof TopologyRequestError && error.status === 403 ? 'Your account cannot read these records.'
        : error instanceof z.ZodError ? 'The response did not match the expected fields.' : 'The source could not return these records.'
      warnings.push(`${label} unavailable. ${reason}`)
      return { data: [], available: false, complete: false, error: reason }
    }
  }
  const [coreServers, proxies, proxyStates, repositories, repositoryStates, mounts, webServers] = await Promise.all([
    readOperationsCollection(read, '/api/v1/backupInfrastructure/managedServers?includeNestedHosts=true', serverSchema),
    optional('Proxy configuration', readOperationsCollection(read, '/api/v1/backupInfrastructure/proxies', proxyConfigSchema)),
    optional('Proxy states', readOperationsCollection(read, '/api/v1/backupInfrastructure/proxies/states', proxyStateSchema)),
    optional('Repository assignments', readOperationsCollection(read, '/api/v1/backupInfrastructure/repositories', repositoryRolesSchema)),
    optional('Repository states', readOperationsCollection(read, '/api/v1/backupInfrastructure/repositories/states', repositoryRoleStateSchema)),
    optional('Mount-server inventory', readOperationsCollection(read, '/api/v1/backupInfrastructure/mountServers', mountRoleSchema)),
    webRead ? optional('Provider-managed servers', readOperationsCollection(path=>{
      const query=new URL(path,'https://vbr.invalid').searchParams
      return webRead('/private-api/v1/backupInfrastructure/managedServers/states',{
        method:'POST',body:{pagination:{skip:Number(query.get('skip')),limit:Number(query.get('limit'))},includeNestedHosts:false},
      })
    },'/managedServers/states',serverSchema,5000,serverIdentity,true)) : null,
  ])
  // The public API returns detailed core configuration. The web inventory also covers plug-in-managed servers.
  const providerTypes=new Set(pluginPlatforms.flatMap(p=>p.servers))
  const merged=new Map(coreServers.data.map(server=>[serverIdentity(server),server]))
  for (const server of webServers?.data || []) {
    if(server.type && providerTypes.has(server.type) && !merged.has(server.id)) merged.set(serverIdentity(server),server)
  }
  const servers={...coreServers,data:[...merged.values()],complete:coreServers.complete && (!webServers || webServers.complete)}
  if (!servers.complete) warnings.unshift('Managed servers: partial collection. Counts describe loaded servers only.')
  return { sourceName, fetchedAt: now.toISOString(), apiRevision: revision, warnings, servers, proxies, proxyStates, repositories, repositoryStates, mounts }
}
