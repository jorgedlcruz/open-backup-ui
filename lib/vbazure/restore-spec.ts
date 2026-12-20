// Open Backup UI v1.6.0
import { z } from 'zod'
import type { AzureRestorePoint } from './object-points'
import { restoreActions, restoreModes, restoreOperations } from './restore-actions'
export { restoreActions, restoreModes, type AzureRestoreAction, type AzureRestoreMode } from './restore-actions'

export type RestoreChoice = {
  id: string
  name: string
  subscriptionId?: string
  regionId?: string
  regionName?: string
  resourceId?: string
  resourceGroupName?: string
  addressSpaces?: string[]
  azureId?: string
  tenantId?: string
  environment?: string
  azureEnvironment?: string
  status?: string
  availability?: string
}
export type AzureDisk = { diskId: string; diskName: string }
export type AzureVmSnapshot = {
  serviceAccountId?: string
  name?: string
  subscription?: RestoreChoice
  resourceGroup?: RestoreChoice
  region?: RestoreChoice
  size?: string
  diskSizeInGb?: number
  osDisk?: AzureDisk
  dataDisks?: AzureDisk[]
  virtualNetwork?: RestoreChoice
  subnet?: { name: string; addressSpace?: string }
  networkSecurityGroup?: RestoreChoice
  availabilityZone?: { name: string }
}

/** Server-discovered resources for this point and the chosen destination account. */
export type AzureRestoreOptions = {
  serviceAccounts: RestoreChoice[]
  snapshot?: AzureVmSnapshot
  disks?: AzureDisk[]
  subscriptions?: RestoreChoice[]
  regions?: RestoreChoice[]
  resourceGroups?: RestoreChoice[]
  networks?: RestoreChoice[]
  subnets?: RestoreChoice[]
  securityGroups?: RestoreChoice[]
  sizes?: string[]
  targets?: RestoreChoice[]
  accounts?: RestoreChoice[]
  sourceServiceAccountId?: string
  sourceRegion?: string
  sourceId?: string
  sourceName?: string
  databases?: string[]
}

const key = z.string().trim().max(2048)
export const restoreDraftSchema = z.object({
  operation: z.enum(restoreOperations),
  mode: z.enum(['original', 'new', 'download']),
  reason: z.string().trim().min(1, 'Enter a reason for the restore.').max(2048),
  serviceAccountId: key.optional(),
  startVmAfterRestore: z.boolean().optional(),
  diskIds: z.array(key.min(1)).max(256).optional(),
  name: z.string().trim().max(255).optional(),
  subscriptionId: key.optional(),
  regionId: key.optional(),
  resourceGroupId: key.optional(),
  networkId: key.optional(),
  subnet: z.string().trim().max(255).optional(),
  securityGroupId: key.optional(),
  vmSizeName: key.optional(),
  targetId: key.optional(),
  accountId: key.optional(),
  enableEntraIdAuthentication: z.boolean().optional(),
  priority: z.enum(['Normal', 'High']).optional(),
  daysToKeep: z.number().int().min(1).max(30).optional(),
}).strict()
export type AzureRestoreDraft = z.infer<typeof restoreDraftSchema>
export type AzureRestoreSpec = { path: string; body: Record<string, unknown> }
export class AzureRestoreError extends Error {}

function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new AzureRestoreError(message)
}

function choose(list: RestoreChoice[] | undefined, id: string | undefined, label: string, fallback?: RestoreChoice) {
  const selected = id || fallback?.id
  if (!list && fallback?.id && fallback.id === selected) return fallback
  const matches = list?.filter(item => selected && item.id === selected)
  requireValue(matches?.length === 1, 'Select a valid ' + label + ' from the current inventory.')
  return matches[0]
}

function targetName(name: string | undefined) {
  requireValue(name && !/[\\/?#]/.test(name), 'Enter a valid destination name.')
  return name
}

function checkPlacement(resource: RestoreChoice, subscription: RestoreChoice, region?: RestoreChoice) {
  const sub = resource.subscriptionId || /^\/subscriptions\/([^/]+)\//i.exec(resource.id)?.[1]
  requireValue(!sub || sub.toLowerCase() === subscription.id.toLowerCase(), 'The destination belongs to a different subscription.')
  const location = resource.regionId || resource.regionName
  if (region && location) {
    const normalized = (name: string) => name.replace(/\s/g, '').toLowerCase()
    requireValue([region.id, region.name].some(name => normalized(name) === normalized(location)),
      'The destination belongs to a different Azure region.')
  }
}

// Only include properties in the v10 restore DTO. Never forward inventory metadata or links.
function location(options: AzureRestoreOptions, draft: AzureRestoreDraft) {
  const source = options.snapshot
  const sub = choose(options.subscriptions, draft.subscriptionId, 'subscription', source?.subscription)
  const site = choose(options.regions, draft.regionId, 'region', source?.region)
  const sameSubscription = sub.id === source?.subscription?.id
  const sameSite = sameSubscription && site.id === source?.region?.id
  const group = choose(options.resourceGroups, draft.resourceGroupId, 'resource group', sameSubscription ? source?.resourceGroup : undefined)
  // Azure permits the resource group itself to be located outside the VM's region.
  checkPlacement(group, sub)
  // Veeam resolves the Azure account in the destination tenant. Keep the
  // inventory identity from this subscription, even for a simple rename.
  const tenantId = sub.tenantId || (sameSubscription && source?.subscription?.tenantId) || group.tenantId
  requireValue(!tenantId || !group.tenantId || tenantId.toLowerCase()===group.tenantId.toLowerCase(),
    'Select a resource group in the destination tenant.')
  const subscription = { id: sub.id, name: sub.name,
    ...(tenantId && {tenantId}), ...(sub.environment && {environment:sub.environment}),
    ...(sub.status && {status:sub.status}), ...(sub.availability && {availability:sub.availability}) }
  const region = { id: site.id, name: site.name }
  const resourceGroup = {
    id: group.id, name: group.name, subscriptionId: sub.id,
    ...(tenantId && {tenantId}),
    ...(group.azureEnvironment && {azureEnvironment:group.azureEnvironment}),
    ...(group.resourceId && { resourceId: group.resourceId }),
    ...(group.regionId && { regionId: group.regionId }),
  }
  return { subscription, region, resourceGroup, sameSite }
}

function alternativeVm(options: AzureRestoreOptions, draft: AzureRestoreDraft) {
  const source = options.snapshot
  requireValue(source?.osDisk?.diskId, 'The selected VM snapshot does not identify an OS disk.')
  const name = targetName(draft.name)
  requireValue(/^[a-z0-9](?:[a-z0-9_.-]{0,62}[a-z0-9_])?$/i.test(name), 'Enter an Azure VM name of up to 64 characters.')
  const { subscription, region, resourceGroup, sameSite } = location(options, draft)
  requireValue(name.toLowerCase() !== (source.name || options.sourceName)?.toLowerCase() ||
    resourceGroup.id !== source.resourceGroup?.id, 'Choose a different VM name for the new location.')
  const vmSizeName = draft.vmSizeName || source.size
  requireValue(vmSizeName && (options.sizes ? options.sizes.includes(vmSizeName) : sameSite && vmSizeName === source.size),
    'Select an available VM size for this region.')
  const network = choose(options.networks, draft.networkId, 'virtual network', sameSite ? source.virtualNetwork : undefined)
  checkPlacement(network, subscription, region)
  const originalNetwork = network.id === source.virtualNetwork?.id
  const subnet = draft.subnet || (originalNetwork ? source.subnet?.name : undefined)
  requireValue(subnet && !/[\\/?#]/.test(subnet), 'Enter a subnet name for the selected virtual network.')
  const liveSubnet=options.subnets && choose(options.subnets,subnet,'subnet')
  const addressSpace=liveSubnet ? liveSubnet.addressSpaces?.[0] :
    originalNetwork && subnet===source.subnet?.name ? source.subnet.addressSpace : undefined
  const security = draft.securityGroupId || (sameSite && source.networkSecurityGroup?.id)
    ? choose(options.securityGroups, draft.securityGroupId, 'network security group', sameSite ? source.networkSecurityGroup : undefined)
    : undefined
  if (security) checkPlacement(security, subscription, region)
  const disk = (diskId: string, suffix: string) => {
    requireValue(diskId, 'A source disk has no identifier. Reload the restore point.')
    return { diskId, name: name + suffix, resourceGroup }
  }
  return {
    name, subscription, region, resourceGroup, vmSizeName,
    virtualNetwork: {
      id: network.id, name: network.name, regionName: network.regionName || region.name,
      ...(network.addressSpaces && { addressSpaces: network.addressSpaces }),
    },
    subnet: { name: subnet, ...(addressSpace && {addressSpace}) },
    ...(security && { networkSecurityGroup: {
      id: security.id, name: security.name, subscriptionId: subscription.id, regionId: region.id,
      ...(security.resourceGroupName && { resourceGroupName: security.resourceGroupName }),
    } }),
    ...(sameSite && source.availabilityZone?.name && { availabilityZone: {
      name: source.availabilityZone.name, subscriptionId: subscription.id, regionId: region.id,
    } }),
    diskType: 'Managed',
    osDisk: disk(source.osDisk.diskId, '-os'),
    dataDisks: (source.dataDisks ?? []).map((item, i) => disk(item.diskId, '-data-' + (i + 1))),
  }
}

function restoreDisks(options: AzureRestoreOptions, draft: AzureRestoreDraft, serviceAccountId: string) {
  const vm = options.snapshot
  const snapshotDisks = [...(vm?.osDisk ? [vm.osDisk] : []), ...(vm?.dataDisks ?? [])]
  const disks = options.disks?.length ? options.disks : snapshotDisks
  const ids = new Set(draft.diskIds)
  const all = new Set(disks.map(disk => disk.diskId))
  requireValue(ids.size && ids.size === draft.diskIds?.length && all.size === disks.length &&
    disks.every(disk => disk.diskId && disk.diskName) && [...ids].every(id => all.has(id)),
  'Select one or more distinct disks from the current restore point.')
  if (draft.mode === 'original') {
    // The appliance API takes the inverse selection for an in-place disk restore.
    // Never omit a known source disk from that exclusion list on a partial inventory read.
    requireValue(snapshotDisks.every(disk => all.has(disk.diskId)), 'The disk inventory is incomplete. Reload the restore point.')
    const excludedDisks = disks.filter(disk => !ids.has(disk.diskId)).map(({ diskId, diskName }) => ({ diskId, diskName }))
    return { toOriginal: { excludedDisks } }
  }
  const { subscription, region, resourceGroup, sameSite } = location(options, draft)
  const prefix = targetName(draft.name)
  requireValue(/^[a-z0-9][a-z0-9_.-]{0,69}$/i.test(prefix), 'Enter a disk name prefix of up to 70 characters.')
  const toAlternative = disks.filter(disk => ids.has(disk.diskId)).map(({ diskId }, i) => {
    const name = prefix + '-disk-' + (i + 1)
    requireValue(!disks.some(source => source.diskName.toLowerCase() === name.toLowerCase()), 'Choose a unique disk name prefix.')
    return { diskId, name, subscription, region, resourceGroup, type: 'Managed', serviceAccountId,
      ...(sameSite && vm?.availabilityZone?.name && { availabilityZone: vm.availabilityZone.name }) }
  })
  return { toAlternative }
}

function databaseRestore(options: AzureRestoreOptions, draft: AzureRestoreDraft) {
  const alternate = draft.mode === 'new'
  const server = alternate ? choose(options.targets, draft.targetId, 'database server') : undefined
  const enableEntraIdAuthentication = draft.enableEntraIdAuthentication === true
  const account = enableEntraIdAuthentication ? undefined : choose(options.accounts, draft.accountId, 'database account')
  if (draft.operation === 'sql') {
    const newName = alternate ? targetName(draft.name) : undefined
    if (server && server.id === options.sourceId && options.sourceName) {
      requireValue(newName?.toLowerCase() !== options.sourceName.toLowerCase(), 'Choose a new SQL database name.')
    }
    return {
      enableEntraIdAuthentication,
      ...(account && { sqlAccountId: account.id }),
      ...(server && { newLocation: { targetServerId: server.id, newName } }),
    }
  }
  const databases = options.databases ?? []
  if (alternate && draft.name) requireValue(databases.length === 1, 'A new database name requires a single source database.')
  const databaseTargetName = alternate && draft.name ? targetName(draft.name) : undefined
  if (server && server.id === options.sourceId) {
    requireValue(databaseTargetName && !databases.some(name => name.toLowerCase() === databaseTargetName.toLowerCase()),
      'Choose a different PostgreSQL server or a new database name.')
  }
  return {
    enableEntraIdAuthentication,
    ...(account && { accountId: account.id }),
    ...(server && { targetServerId: server.id }),
    ...(databases.length && { databasesRestoreOptions: databases.map(databaseSourceName => ({
      databaseSourceName, databaseTargetName: databaseTargetName || databaseSourceName,
    })) }),
  }
}

const actions = { vm: 'restoreVirtualMachine', disks: 'restoreDisk', files: 'restoreFile', sql: 'restoreDb',
  postgres: 'restore', cosmos: 'restore', vnet: 'restore', retrieve: 'retrieveData' } as const

/** Construct an appliance request from an authoritative point and server-resolved options. */
export function buildRestoreSpec(point: AzureRestorePoint, input: AzureRestoreDraft, options: AzureRestoreOptions): AzureRestoreSpec {
  const parsed = restoreDraftSchema.safeParse(input)
  if (!parsed.success) throw new AzureRestoreError('Review the restore settings and enter a reason.')
  const draft = parsed.data
  const { operation, mode, reason } = draft
  requireValue(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(point.id) && restoreActions(point).includes(operation),
    'This action is unavailable for the selected restore point.')
  requireValue(restoreModes(operation, point).includes(mode), 'Choose a supported restore location.')
  const path = '/restorePoints/' + point.source + '/' + point.id + '/' + actions[operation]
  if (operation === 'retrieve') {
    requireValue(draft.priority && draft.daysToKeep, 'Choose a retrieval priority and the number of days to keep the data.')
    return { path, body: { dataRetrievalPriority: draft.priority, daysToKeep: draft.daysToKeep } }
  }
  if (mode === 'download') return { path, body: { reason, flrRto: false } }
  const serviceAccountId = choose(options.serviceAccounts, draft.serviceAccountId, 'service account').id
  const base = { reason, serviceAccountId }
  const sourceServiceAccountId = options.sourceServiceAccountId || options.snapshot?.serviceAccountId
  const source = sourceServiceAccountId ? { sourceServiceAccountId } : {}
  switch (operation) {
    case 'vm':
      return { path, body: { ...base, ...source, startVmAfterRestore: draft.startVmAfterRestore === true,
        ...(mode === 'new' && { toAlternative: alternativeVm(options, draft) }) } }
    case 'disks':
      return { path, body: { ...base, ...source, ...restoreDisks(options, draft, serviceAccountId) } }
    case 'files': {
      if (point.source === 'virtualMachines') return { path, body: { ...base, flrRto: true } }
      const targetFileShareId = mode === 'new' ? choose(options.targets, draft.targetId, 'file share').id : options.sourceId
      requireValue(targetFileShareId, 'The target file share is unavailable.')
      requireValue(mode === 'original' || targetFileShareId !== options.sourceId, 'Select a different target file share.')
      return { path, body: { ...base, ...source, targetFileShareId } }
    }
    case 'sql':
    case 'postgres':
      return { path, body: { ...base, ...databaseRestore(options, draft) } }
    case 'cosmos': {
      const target = choose(options.targets, draft.targetId, 'Cosmos DB account')
      requireValue(target.id !== options.sourceId, 'Choose a different destination account.')
      const account = draft.accountId ? choose(options.accounts, draft.accountId, 'database account') : undefined
      const azureId = target.azureId || target.resourceId
      requireValue(azureId, 'The selected Cosmos DB account has no Azure ID.')
      // This v10 operation uses PascalCase, including the Azure resource ID of the destination.
      return { path, body: { ServiceAccountId: serviceAccountId, TargetCosmosDbAccountId: azureId,
        Reason: reason, ...(account && { DatabaseAccountId: account.id }) } }
    }
    case 'vnet': {
      const sourceRegion = options.sourceRegion
      requireValue(sourceRegion, 'The source Azure region is unavailable.')
      if (mode === 'original') return { path, body: { ...base, sourceRegion, restoreType: 'ToOriginal' } }
      const subscriptionId = choose(options.subscriptions, draft.subscriptionId, 'subscription').id
      const regionId = choose(options.regions, draft.regionId, 'region').id
      const suffix = targetName(draft.name)
      return { path, body: { ...base, sourceRegion, restoreType: 'ToDifferent', toAlternative: { subscriptionId, regionId, suffix } } }
    }
  }
}
