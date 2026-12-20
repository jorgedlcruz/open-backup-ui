// Open Backup UI v1.6.0
import { number, readAzurePages, record, rows, text } from './collect'
import type { AzureObject, AzureRead } from './model'
import type { AzureRestorePoint } from './object-points'
import { AzureRestoreError, restoreActions, type AzureDisk, type AzureRestoreDraft, type AzureRestoreOptions,
  type AzureVmSnapshot, type RestoreChoice } from './restore-spec'

type Row = Record<string, unknown>
type Query = Record<string, string | number | boolean>
type Keys = 'subscriptionId' | 'regionId' | 'resourceId' | 'regionName' | 'resourceGroupName' | 'azureId'
  | 'tenantId' | 'environment' | 'azureEnvironment' | 'availability' | 'status'

const purpose = {
  virtualMachines: 'VirtualMachineRestore', fileShares: 'AzureFiles', sql: 'AzureSqlRestore',
  postgresFlexible: 'PostgresFlexibleServerRestore', 'cosmosDb/repository': 'CosmosRestore', vnets: 'VnetRestore',
} as const
const subscriptionFields = ['tenantId','environment','status','availability'] as const
const groupFields = ['subscriptionId', 'regionId', 'resourceId', 'tenantId', 'azureEnvironment'] as const
const securityFields = ['subscriptionId', 'regionId', 'resourceGroupName'] as const
const same = (a: unknown, b: string) => !!b && text(a).toLowerCase() === b.toLowerCase()

function choice(row: Row, fields: readonly Keys[] = []): RestoreChoice | undefined {
  const id = text(row.id), name = text(row.name)
  if (!id || !name) return
  const result: RestoreChoice = { id, name }
  for (const key of fields) if (text(row[key])) result[key] = text(row[key])
  return result
}

function network(row: Row) {
  const result = choice(row, ['regionName', 'subscriptionId'])
  if (result && Array.isArray(row.addressSpaces)) result.addressSpaces = row.addressSpaces.map(text).filter(Boolean)
  return result
}

function choices(items: Row[], fields: readonly Keys[] = []) {
  return items.flatMap(row => choice(row, fields) ?? [])
}

function disk(row: Row): AzureDisk | undefined {
  const diskId = text(row.diskId), diskName = text(row.diskName)
  if (diskId && diskName) return { diskId, diskName }
}

function snapshot(row: Row): AzureVmSnapshot {
  const subnet = text(record(row.subnet).name), zone = text(record(row.availabilityZone).name)
  const osDisk = disk(record(row.osDisk))
  const content = rows(row.dataDisks)
  const dataDisks = content.flatMap(item => disk(item) ?? [])
  if (content.length !== dataDisks.length || (row.osDisk && !osDisk)) throw new AzureRestoreError('Some source disks are missing identifiers.')
  return {
    name: text(row.name), serviceAccountId: text(row.serviceAccountId) || undefined,
    subscription: choice(record(row.subscription),subscriptionFields), region: choice(record(row.region)),
    diskSizeInGb:number(row.diskSizeInGb),
    resourceGroup: choice(record(row.resourceGroup), groupFields), size: text(row.size),
    virtualNetwork: network(record(row.virtualNetwork)), networkSecurityGroup: choice(record(row.networkSecurityGroup), securityFields),
    subnet: subnet ? { name: subnet, addressSpace:text(record(row.subnet).addressSpace)||undefined } : undefined,
    availabilityZone: zone ? { name: zone } : undefined, osDisk, dataDisks,
  }
}

async function vmOptions(read: AzureRead, object: AzureObject, point: AzureRestorePoint): Promise<Partial<AzureRestoreOptions>> {
  const scope = { RestorePointId: point.id, VirtualMachineId: object.resourceId }
  const [vms, disks] = await Promise.all([
    readAzurePages(read, '/restorePoints/virtualMachines/snapshots', scope),
    readAzurePages(read, '/restorePoints/virtualMachines/diskSnapshots', scope),
  ])
  if (vms.items.length > 1 || (vms.items.length && !same(vms.items[0].vmId, object.resourceId))) {
    throw new AzureRestoreError('The VM snapshot does not match this protected object.')
  }
  const vm = vms.complete && vms.items.length === 1 ? snapshot(vms.items[0]) : undefined
  const fromVm = [...(vm?.osDisk ? [vm.osDisk] : []), ...(vm?.dataDisks ?? [])]
  const fromDisks = disks.complete ? disks.items.flatMap(item => disk(item) ?? []) : []
  // In-place restores exclude unselected disks. Never submit a partial exclusion list.
  if (disks.complete && fromDisks.length !== disks.items.length ||
    fromVm.length && fromDisks.length && (fromVm.length !== fromDisks.length ||
      !fromVm.every(item => fromDisks.some(other => item.diskId === other.diskId)))) {
    throw new AzureRestoreError('The source disk lists disagree. Refresh the restore point.')
  }
  // Match the appliance wizard's source account for snapshots. Repository
  // backups can have an empty account list and use the VM's stored account.
  const snapshotAccount=disks.complete && disks.items.flatMap(item=>
    Array.isArray(item.snapshotAccounts) ? item.snapshotAccounts.map(text) : []).find(Boolean)
  return { snapshot: vm, disks: fromVm.length ? fromVm : fromDisks, sourceServiceAccountId:snapshotAccount || vm?.serviceAccountId }
}

async function sourceOptions(read: AzureRead, object: AzureObject, point: AzureRestorePoint): Promise<Partial<AzureRestoreOptions>> {
  if (point.source === 'virtualMachines') return vmOptions(read, object, point)
  if (point.source === 'fileShares' || point.source === 'cosmosDb/repository') return { sourceId: object.resourceId }
  if (point.source !== 'sql' && point.source !== 'postgresFlexible' && point.source !== 'vnets') return {}
  const raw = record(await read('/api/v10/restorePoints/' + point.source + '/' + point.id))
  if (!same(raw.id, point.id)) throw new AzureRestoreError('The restore point has changed.')
  if (point.source === 'vnets') return { sourceRegion: text(raw.regionId), sourceId: text(raw.subscriptionId) }
  if (point.source === 'sql' && same(raw.databaseId, object.resourceId)) {
    return { sourceId: text(raw.sqlServerId), sourceName: text(raw.databaseName) || object.name }
  }
  if (point.source === 'postgresFlexible' && same(raw.serverId, object.resourceId)) {
    return { sourceId: object.resourceId, databases: rows(raw.databases).map(item => text(item.databaseSourceName)).filter(Boolean) }
  }
  throw new AzureRestoreError('The restore point does not belong to this object.')
}

async function serviceChoices(read: AzureRead, role: string) {
  const page = await readAzurePages(read, '/accounts/azure/service', { Purpose: role })
  // Filter again in case an appliance ignores the Purpose query. Only safe display fields leave this module.
  return page.items.filter(item =>
    Array.isArray(item.purposes) && item.purposes.includes(role) &&
    (!item.accountState || item.accountState === 'Created') &&
    (!item.cloudState || ['Valid', 'Unknown'].includes(text(item.cloudState)))
  ).flatMap(item => choice({ id: item.accountId, name: item.name }) ?? [])
}

async function placement(read: AzureRead, options: AzureRestoreOptions, account: string, selected: Partial<AzureRestoreDraft>) {
  const get = async (name: string, query: Query) => (await readAzurePages(read, '/cloudInfrastructure/' + name, query)).items
  const vm = options.snapshot
  const subscriptions = await get('subscriptions', { AccountId: account })
  options.subscriptions = choices(subscriptions.filter(item => item.status !== 'Disabled' && item.availability !== 'NotAvailable'),subscriptionFields)
  const subscriptionId = selected.subscriptionId || vm?.subscription?.id || options.sourceId
  if (!subscriptionId || !options.subscriptions.some(item => item.id === subscriptionId)) return
  const scope = { SubscriptionId: subscriptionId, ServiceAccountId: account }
  const vnet = selected.operation === 'vnet'
  const [regions, groups] = await Promise.all([get('regions', scope), vnet ? [] : get('resourceGroups', scope)])
  options.regions = choices(regions)
  if (vnet) return
  options.resourceGroups = choices(groups.filter(row => !row.subscriptionId || same(row.subscriptionId, subscriptionId)), groupFields)
  const region = selected.regionId || vm?.region?.id
  if (selected.operation !== 'vm' || !region || !options.regions.some(item => item.id === region)) return
  const location = { ...scope, RegionId: region }
  const [nets, security, sizes] = await Promise.all([
    get('virtualNetworks', location), get('networkSecurityGroups', location),
    read('/api/v10/cloudInfrastructure/virtualMachineSizes', { ...scope, Region: region }),
  ])
  options.networks = nets.flatMap(row => {
    const result = network(row)
    // Azure resource IDs can differ only by case between the persisted snapshot and the live network.
    if (result && vm?.virtualNetwork && same(result.id, vm.virtualNetwork.id)) result.id = vm.virtualNetwork.id
    return result ?? []
  })
  options.securityGroups = choices(security.filter(row => (!row.subscriptionId || same(row.subscriptionId, subscriptionId)) &&
    (!row.regionId || same(row.regionId, region))), securityFields)
  const originalGroup=vm?.networkSecurityGroup
  if (originalGroup) for (const group of options.securityGroups) {
    if (same(group.id,originalGroup.id)) group.id=originalGroup.id
  }
  options.sizes = [...new Set(rows(sizes).filter(item => !item.subscriptionId || same(item.subscriptionId, subscriptionId))
    .map(item => text(item.name)).filter(Boolean))].sort()
  // Veeam expands a single network by its base64 Azure resource ID.
  // Only use IDs resolved in the current account, subscription and region.
  const selectedNet=options.networks.find(net=>net.id===(selected.networkId || vm?.virtualNetwork?.id))
  if (!selectedNet) return
  const encoded=encodeURIComponent(Buffer.from(selectedNet.id,'utf8').toString('base64'))
  const detail=record(await read('/api/v10/cloudInfrastructure/virtualNetworks/'+encoded,
    {accountId:account,Expand:'Subnets'}).catch(error=>{
      if ([404,405].includes(Number(record(error).status))) return undefined
      throw error
    }))
  const subnets=record(detail._embeddedResources).subnets
  if (subnets===undefined) return
  if (!same(detail.id,selectedNet.id) || !Array.isArray(subnets)) {
    throw new AzureRestoreError('The subnet list does not match the selected network. Refresh the destination.')
  }
  options.subnets=rows(subnets).flatMap(item=>{
    const name=text(item.name), addressSpace=text(item.addressSpace)
    return name ? [{id:name,name,...(addressSpace && {addressSpaces:[addressSpace]})}] : []
  })
}

/** Run again with freshly resolved object and point immediately before building a request. */
export async function getRestoreOptions(read: AzureRead, object: AzureObject, point: AzureRestorePoint,
  selection: Partial<AzureRestoreDraft>): Promise<AzureRestoreOptions> {
  const allowed = restoreActions(point)
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(point.id) || !allowed.length ||
      (selection.operation && !allowed.includes(selection.operation)) || point.source === 'cosmosDb/continuous') {
    throw new AzureRestoreError('The requested operation is unavailable for this restore point.')
  }
  if (allowed.includes('retrieve')) return { serviceAccounts: [] }
  const [serviceAccounts, source] = await Promise.all([
    serviceChoices(read, purpose[point.source]), sourceOptions(read, object, point),
  ])
  const options: AzureRestoreOptions = { serviceAccounts, sourceName: object.name, ...source }
  const account = selection.serviceAccountId
  if (account && !serviceAccounts.some(item => item.id === account)) throw new AzureRestoreError('Select an eligible service account.')
  const action = selection.operation
  if (action === 'sql' || action === 'postgres' || action === 'cosmos') {
    options.accounts = choices((await readAzurePages(read, '/accounts/standard/names', { Type: 'Database' })).items)
  }
  if (!action || selection.mode !== 'new' || !account) return options
  if (action === 'vm' || action === 'disks' || action === 'vnet') {
    await placement(read, options, account, selection)
  } else {
    const targets = { sql: '/cloudInfrastructure/sqlServers', postgres: '/postgresFlexibleServers',
      files: '/fileShares', cosmos: '/cosmosDb' } as const
    if (action === 'retrieve' || (action === 'files' && point.source !== 'fileShares')) return options
    const page = await readAzurePages(read, targets[action], { ServiceAccountId: account })
    options.targets = choices(page.items.filter(row => !row.isDeleted &&
      (!(action === 'cosmos' || action === 'files') || row.id !== options.sourceId)), action === 'cosmos' ? ['azureId'] : [])
  }
  return options
}
