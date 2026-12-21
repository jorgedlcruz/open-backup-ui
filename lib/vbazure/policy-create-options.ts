// Open Backup UI v1.6.0
import { templateRow } from './policy-templates'
import type { AzureClient } from '../server/vbazure'
import { readAzurePages, record, rows, text, number } from './collect'
import type { AzureRead } from './model'
import type { PolicyChoice, PolicyDraft, PolicyOptions, PolicyVm, PolicyVmPage } from './policy-create'
import { azureRead, cached, type Pending } from './service'

export const policyPaths = {
  classic: '/policies/virtualMachines',
  sla: '/policy/slaBased/virtualMachines',
} as const

type Row = Record<string, unknown>
export class PolicyError extends Error {
  constructor(message: string, readonly status = 400, readonly uncertain = false) { super(message) }
}

export async function inventoryRows(read: AzureRead, path: string, query?: Parameters<AzureRead>[1]) {
  const page = await readAzurePages(read, path, query)
  if (!page.complete) throw new PolicyError('Azure returned incomplete policy options. Refresh and try again.', 502)
  return page.items
}

function choices(items: Row[], details: (row: Row) => Partial<PolicyChoice>): PolicyChoice[] {
  return items.filter(row => text(row.id) && text(row.name)).map(row => ({
    id: text(row.id), name: text(row.name), ...details(row),
  })).sort((a,b) => a.name.localeCompare(b.name))
}

export async function accounts(read: AzureRead) {
  const list = await inventoryRows(read, '/accounts/azure/service', {Purpose:'VirtualMachineBackup'})
  return list.filter(a => Array.isArray(a.purposes) && a.purposes.includes('VirtualMachineBackup')
    && (!a.accountState || a.accountState === 'Created') && (!a.cloudState || ['Valid','Unknown'].includes(text(a.cloudState)))
    && text(a.accountId) && text(a.tenantId) && text(a.name))
}

export function accountScope(list: Row[], id: string) {
  const account = list.find(a => a.accountId === id)
  if (!account) throw new PolicyError('Select an Azure service account with VM backup permissions.',409)
  return { TenantId: text(account.tenantId), ServiceAccountId: id }
}

export function backupRepository(row: Row) {
  return row.status === 'Ready' && ['Backup','VeeamVault'].includes(text(row.repositoryType))
    && row.storageTier !== 'Archive' && row.storageTier !== 'Unknown'
}

export function slaSettings(row: Row) {
  const config = record(row.slaConfiguration)
  const active = (group: unknown) => Object.values(record(group)).some(schedule => record(schedule).scheduleEnabled === true)
  return {
    snapshots: active(config.snapshot),
    requiresStorage: active(config.backup),
    requiresArchive: record(record(config.backup).archive).scheduleEnabled === true,
  }
}

export function storageSettings(row: Row) {
  const config = record(row.storageConfiguration)
  const hasTarget = (value: unknown) => !!text(record(value).defaultRepositoryId) || !!rows(record(value).items).length
  return { hasBackup: hasTarget(config.backupRepository), hasArchive: hasTarget(config.archiveRepository) }
}

export async function policyOptions(client: AzureClient): Promise<PolicyOptions> {
  const read = azureRead(client)
  const [list, allRegions, repositories, slas, storage, time] = await Promise.all([
    accounts(read), inventoryRows(read, '/cloudInfrastructure/regions'),
    inventoryRows(read, '/repositories'),
    inventoryRows(read, '/policyTemplates/slaTemplate'), inventoryRows(read, '/policyTemplates/storageTemplate'),
    read('/api/v10/system/time'),
  ])
  return {
    source: { id:client.id, name:client.name },
    accounts: list.map(a => ({ id:text(a.accountId), name:text(a.name) })),
    repositories: choices(repositories.filter(backupRepository), row => ({
      detail: [text(row.regionName),text(row.storageTier)].filter(Boolean).join(' · '),
    })),
    slas: choices(slas.filter(row => {
      const config = slaSettings(row)
      return config.snapshots || config.requiresStorage
    }), row => {
      const { requiresStorage, requiresArchive } = slaSettings(row)
      const target = number(record(record(row.slaConfiguration).threshold).metTargetAbove)
      return { requiresStorage, requiresArchive, schedules:templateRow(row,'sla')?.schedules, detail: target === undefined ? text(row.description) : target + '%' }
    }),
    storage: choices(storage.filter(row => storageSettings(row).hasBackup), row => ({
      hasArchive: storageSettings(row).hasArchive,
      detail: text(record(record(row.storageConfiguration).backupRepository).defaultRepositoryName) || text(row.description),
    })),
    regions: choices(allRegions, () => ({})),
    timeZone: text(record(time).timeZone),
  }
}

type Scope = ReturnType<typeof accountScope>
type Kind = PolicyDraft['kind']

/** Use the appliance inventory, not just protected items. Only the VM backup role can scope these reads. */
export async function readVms(read: AzureRead, scope: Scope) {
  const [vms, classic, sla] = await Promise.all([
    inventoryRows(read, '/virtualMachines', {...scope, ExistsState:'OnlyExists'}),
    inventoryRows(read, policyPaths.classic + '/protectedItems'),
    inventoryRows(read, policyPaths.sla + '/protectedItems'),
  ])
  const owned = (list: Row[]) => new Set(list.map(v => text(v.resourceId)))
  return {
    vms: vms.filter(vm => vm.tenantId === scope.TenantId && !vm.isDeleted && text(vm.id) && text(vm.name)),
    classic: owned(classic), sla: owned(sla),
  }
}

type Inventory = Awaited<ReturnType<typeof readVms>>
const pages = new Map<string,Pending<Inventory>>()
export function invalidatePicker(scope: string) {
  for (const key of pages.keys()) if (key.startsWith(scope + '/')) pages.delete(key)
}

export function unavailableVm(inventory: Inventory, vm: Row, kind?: Kind) {
  if (vm.isController) return 'The backup appliance cannot protect itself.'
  if (vm.hasEphemeralOsDisk) return 'This VM uses an ephemeral OS disk.'
  if (!text(vm.regionName)) return 'The VM region is unavailable.'
  if (kind && inventory[kind].has(text(vm.id))) return 'Already protected by a higher-priority policy of this type.'
}

// A short-lived source/account-scoped cache keeps name, region, group and subscription
// searches responsive. Review and submit always resolve the full selection again.
export async function policyVms(client: AzureClient, account: string, search: string, region: string,
  offset: number, limit: number, kind?: Kind, refresh = false): Promise<PolicyVmPage> {
  const read = azureRead(client)
  const inventory = await cached(pages,client.scope + '/' + account,async () =>
    readVms(read, accountScope(await accounts(read), account)),refresh,30_000,8)
  const query = search.trim().toLowerCase()
  const filtered = inventory.vms.filter(row => (!region || row.regionName === region) && (!query ||
    [row.name,row.regionName,row.regionDisplayName,row.subscriptionName,row.resourceGroupName,row.id].some(v =>
      text(v).toLowerCase().includes(query))))
  filtered.sort((a,b) => text(a.name).localeCompare(text(b.name)) || text(a.id).localeCompare(text(b.id)))
  const items = filtered.slice(offset,offset+limit).map((row): PolicyVm => {
    const id = text(row.id)
    return {
      id, name:text(row.name), region:text(row.regionDisplayName) || text(row.regionName), regionId:text(row.regionName),
      subscription:text(row.subscriptionName), resourceGroup:text(row.resourceGroupName), os:text(row.osType),
      sizeGB:number(row.totalSizeInGB), protected:inventory.classic.has(id) || inventory.sla.has(id),
      disabledReason:unavailableVm(inventory,row,kind),
    }
  })
  return {items,total:filtered.length}
}
