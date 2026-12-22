// Open Backup UI v1.6.0
import { optionalReadFailure, readAzurePages, record, rows, text } from './collect'
import { costRegion } from './cost-regions'
import type { AzureRead } from './model'

export type BackupResource = {
  subscriptionId: string
  group: string
  kind: 'repository' | 'snapshot' | 'worker' | 'appliance'
  resourceId?: string
  region?: string
  policyId?: string
}

const provider = {
  repository: 'Microsoft.Storage/storageAccounts',
  snapshot: 'Microsoft.Compute/snapshots',
  worker: 'Microsoft.Compute/virtualMachines',
  appliance: 'Microsoft.Compute/virtualMachines',
}
const guid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
const groupName = /^[\p{L}\p{N}_.()-]{1,90}$/u
const arm = /^\/subscriptions\/([^/]+)\/resourceGroups\/([^/]+)(?:\/providers\/([^/]+\/[^/]+)\/([\w.-]{1,260}))?$/i
const lower = (value: unknown) => text(value).toLowerCase()

// Links are identifiers only. Never request a provider-supplied URL.
function pointId(disk: Record<string, unknown>) {
  const href = text(record(record(disk._links).restorepoint).href)
  const id = href.match(/\/restorePoints\/virtualMachines\/([^/?#]+)\/?(?:[?#].*)?$/i)?.[1]
  return id && guid.test(id) ? id.toLowerCase() : ''
}

// An expired session does not invalidate an otherwise valid resource ID.
// Limit enrichment to snapshot sessions, avoiding thousands of empty SLA runs.
async function snapshotOwners(read:AzureRead, disks:Record<string,unknown>[]) {
  const owners = new Map<string, {region?:string; policyId?:string}>()
  const wanted = new Set(disks.map(pointId).filter(Boolean))
  if (!wanted.size) return owners
  const bounded:AzureRead = (path,query) => {
    if (Number(query?.Offset) >= 5000) throw Error('Snapshot ownership lookup limit reached.')
    return read(path,query)
  }
  const points = await readAzurePages(bounded, '/restorePoints/virtualMachines')
  const retained = points.items.filter(p => wanted.has(lower(p.id)) && p.backupDestination === 'Snapshot')
  if (!retained.length) return owners
  const sessions = await readAzurePages(bounded, '/jobSessions', {Types:'PolicySnapshot'})
  const policies = new Map<string,string>()
  for (const session of sessions.items) {
    const policy = lower(record(session.backupJobInfo).policyId)
    const id = lower(session.id)
    if (session.type === 'PolicySnapshot' && guid.test(policy) && guid.test(id)) policies.set(id,policy)
  }
  for (const point of retained) {
    owners.set(lower(point.id), {
      region:text(point.regionName) || undefined,
      policyId:policies.get(lower(point.jobSessionId)),
    })
  }
  return owners
}

// These are placement hints and individual resources, never proof that the
// entire group is dedicated to backups. Do not use protected-object groups.
export async function discoverBackupResources(read: AzureRead, subscriptionIds: string[]): Promise<{
  resources: BackupResource[]; partial: boolean
}> {
  const allowed = new Set(subscriptionIds.filter(id => guid.test(id)).map(lower))
  let partial = subscriptionIds.some(id => !guid.test(id))
  if (!allowed.size) return { resources: [], partial }

  const found = new Map<string, BackupResource>()
  function add(kind: BackupResource['kind'], subscription: unknown, group: unknown, resource?: unknown,
    region?: string, policyId?: string) {
    const id = text(resource)
    const match = arm.exec(id)
    const subscriptionId = lower(subscription) || lower(match?.[1])
    const name = text(group) || text(match?.[2])
    if (guid.test(subscriptionId) && !allowed.has(subscriptionId)) return
    if (!allowed.has(subscriptionId) || !groupName.test(name) || name.endsWith('.')) {
      partial = true
      return
    }
    if (id && (!match || lower(match[1]) !== subscriptionId || lower(match[2]) !== lower(name) ||
      lower(match[3]) !== lower(provider[kind]))) {
      partial = true
      return
    }
    const key = kind + '/' + subscriptionId + '/' + lower(name)
    if (id) {
      found.delete(key)
      found.set(kind + ':' + lower(id), { subscriptionId, group:name, kind, resourceId:id,
        ...(region && {region:costRegion(region)}), ...(policyId && {policyId}) })
    } else {
      found.set(key, { subscriptionId, group:name, kind })
    }
  }

  // Discovery runs alongside the cost view. Keep the same paging and error
  // handling as inventory, but bound large snapshot and storage listings.
  async function page(path: string) {
    const result = await readAzurePages((url, query) => {
      const offset = Number(query?.Offset)
      if (offset >= 5000) throw new Error('Backup resource discovery limit reached.')
      return read(url, path === '/cloudInfrastructure/storageAccounts' ? { offset, limit:500 } : query)
    }, path)
    if (!result.complete || result.items.length > 5000) partial = true
    return result.items.slice(0, 5000)
  }
  const [server, subscriptions, networks, workers, repositories, policies, snapshots] = await Promise.all([
    read('/api/v10/system/serverInfo').then(record).catch(error => {
      optionalReadFailure(error)
      partial = true
      return record(null)
    }),
    page('/cloudInfrastructure/subscriptions'), page('/workers/networkConfiguration'), page('/workers'),
    page('/repositories'), page('/policy/slaBased/virtualMachines'), page('/restorePoints/virtualMachines/diskSnapshots'),
  ])

  if (server.azureVmId || server.resourceGroup) add('appliance', server.subscriptionId, server.resourceGroup, server.azureVmId)
  for (const row of subscriptions) if (row.workerResourceGroupName) add('worker', row.id, row.workerResourceGroupName)
  for (const row of networks) {
    // The selected virtual network may be shared or in a different group.
    if (row.resourceGroup) add('worker', text(row.subscriptionId) || server.subscriptionId, row.resourceGroup)
  }
  for (const row of workers) add('worker', undefined, undefined, row.resourceId, text(row.region))

  // A repository references Veeam's storage account key, not its Azure ID.
  const accounts = new Set(repositories.map(row => lower(row.azureStorageAccountId)).filter(Boolean))
  if (accounts.size) {
    for (const row of await page('/cloudInfrastructure/storageAccounts')) {
      if (!accounts.delete(lower(row.id))) continue
      add('repository', row.subscriptionId, row.resourceGroupName, row.resourceId)
    }
    if (accounts.size) partial = true
  }

  const destinations = policies.flatMap(row => rows(row.snapshotDestinations))
    .filter(row => allowed.has(lower(row.subscriptionId)))
  const unresolved = new Set<string>()
  for (const row of destinations) {
    const id = lower(row.subscriptionId), key = text(row.resourceGroupId)
    const target = arm.exec(key)
    if (target && !target[3] && lower(target[1]) === id) add('snapshot', id, target[2])
    else if (key && !key.includes('/')) unresolved.add(id + '/' + lower(key))
    else partial = true
  }
  if (unresolved.size) {
    for (const row of await page('/cloudInfrastructure/resourceGroups')) {
      if (unresolved.delete(lower(row.subscriptionId) + '/' + lower(row.id))) add('snapshot', row.subscriptionId, row.name)
    }
    if (unresolved.size) partial = true
  }
  const owners = await snapshotOwners(read, snapshots)
  for (const row of snapshots) {
    // DiskSnapshot.name is the snapshot name. diskId and diskName describe
    // the protected disk and are never billable snapshot identifiers.
    const group = record(row.resourceGroup), prefix = arm.exec(text(group.resourceId))
    const id = lower(record(row.subscription).id) || lower(group.subscriptionId) || lower(prefix?.[1])
    const name = text(group.name) || text(prefix?.[2])
    if ((prefix && (prefix[3] || lower(prefix[1]) !== id || lower(prefix[2]) !== lower(name))) ||
      (group.subscriptionId && lower(group.subscriptionId) !== id)) {
      partial = true
      continue
    }
    const snapshot = text(row.name)
    if (!snapshot || !id || !name) { partial = true; continue }
    const owner = owners.get(pointId(row))
    add('snapshot', id, name, '/subscriptions/' + id + '/resourceGroups/' + name + '/providers/' + provider.snapshot + '/' + snapshot,
      owner?.region || text(record(row.region).name), owner?.policyId)
  }
  return { resources: Array.from(found.values()), partial }
}
