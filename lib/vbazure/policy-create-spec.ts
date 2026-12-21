// Open Backup UI v1.6.0
import { z } from 'zod'
import type { AzureRead } from './model'
import { number, record, text } from './collect'
import type { PolicyDraft } from './policy-create'
import { accounts, accountScope, backupRepository, inventoryRows, PolicyError, policyPaths,
  readVms, slaSettings, storageSettings, unavailableVm } from './policy-create-options'

const identifier = z.string().regex(/^[\w-]{1,512}$/)
const hours = z.array(z.number().int().min(0).max(23)).max(24)
  .refine(list => new Set(list).size === list.length)
const draft = z.object({
  kind:z.enum(['classic','sla']), name:z.string().trim().min(1).max(255).regex(/^[^\r\n\t]+$/),
  description:z.string().trim().max(4096).optional(),
  accountId:identifier, vmIds:z.array(identifier).min(1).max(500).refine(list => new Set(list).size === list.length),
  enabled:z.boolean(), applicationAware:z.boolean().optional(), copyTags:z.boolean().optional(),
  retryCount:z.number().int().min(0).max(10).optional(),
  slaId:identifier.optional(), storageId:identifier.optional(), repositoryId:identifier.optional(),
  snapshotHours:hours.optional(), snapshotsToKeep:z.number().int().min(1).max(1000).optional(),
  backupHours:hours.optional(), backupDays:z.number().int().min(1).max(9999).optional(),
  weekdaysOnly:z.boolean().optional(),
}).strict()

export const vmSearch = z.object({
  source:identifier, account:identifier, kind:z.enum(['classic','sla']).optional(),
  q:z.string().max(512).default(''), region:z.string().max(256).default(''),
  offset:z.coerce.number().int().min(0).max(50000).default(0),
  limit:z.coerce.number().int().min(1).max(500).default(25), refresh:z.enum(['0','1']).optional(),
}).strict()

const base = {source:identifier,draft}
export const policyRequest = z.discriminatedUnion('action',[
  z.object({...base,action:z.literal('review')}).strict(),
  z.object({...base,action:z.literal('create'),token:z.string().uuid()}).strict(),
])
export type PolicyRequest = z.infer<typeof policyRequest>
type Scope = ReturnType<typeof accountScope>

async function classicSelection(read: AzureRead, scope: Scope, selection: PolicyDraft) {
  const { snapshotHours, snapshotsToKeep, backupHours, backupDays, repositoryId } = selection
  if (selection.slaId || selection.storageId || (!snapshotHours?.length && !backupHours?.length)) {
    throw new PolicyError('Choose at least one daily snapshot or backup time.')
  }
  const dailySchedule: Record<string,unknown> = {
    dailyType:selection.weekdaysOnly ? 'WeekDays' : 'Everyday', runsPerHour:1,
  }
  if (snapshotHours?.length) {
    if (!snapshotsToKeep) throw new PolicyError('Specify the number of snapshots to keep.')
    dailySchedule.snapshotSchedule = {hours:snapshotHours,snapshotsToKeep}
  }
  let repository
  if (backupHours?.length) {
    if (!repositoryId || !backupDays) throw new PolicyError('Select a repository and backup retention period.')
    repository = (await inventoryRows(read,'/repositories',scope)).find(r => r.id === repositoryId && backupRepository(r))
    if (!repository) throw new PolicyError('The backup repository is unavailable. Select a ready repository.',409)
    dailySchedule.backupSchedule = {
      hours:backupHours, targetRepositoryId:repositoryId,
      retention:{timeRetentionDuration:backupDays,retentionDurationType:'Days'},
    }
  }
  const timeZone = text(record(await read('/api/v10/system/time')).timeZone)
  return {
    settings:{dailySchedule},
    context:[timeZone, repository?.name, repository?.regionId, repository?.storageTier],
  }
}

async function slaSelection(read: AzureRead, selection: PolicyDraft) {
  if (selection.backupHours?.length || selection.snapshotHours?.length || selection.repositoryId) {
    throw new PolicyError('Use the SLA and storage profile to set the backup schedule.')
  }
  const sla = (await inventoryRows(read,'/policyTemplates/slaTemplate')).find(r => r.id === selection.slaId)
  if (!sla) throw new PolicyError('Select an available SLA.',409)
  const {snapshots,requiresStorage,requiresArchive} = slaSettings(sla)
  if (!snapshots && !requiresStorage) throw new PolicyError('The selected SLA has no active schedules.',409)
  const settings: Record<string, unknown> = {
    slaPolicyTemplateId:sla.id,
    slaPolicyNotificationSettings:{enableNotifications:false,email:'',includeOnlyMissedSlaAndRemovedVms:false},
    snapshotDestinations:[],
  }
  let profile
  if (requiresStorage) {
    profile = (await inventoryRows(read,'/policyTemplates/storageTemplate')).find(r => r.id === selection.storageId)
    if (!profile || !storageSettings(profile).hasBackup) throw new PolicyError('Select an available storage profile.',409)
    if (requiresArchive && !storageSettings(profile).hasArchive) {
      throw new PolicyError('Select a storage profile with an archive repository.',409)
    }
    settings.storagePolicyTemplateId = profile.id
  }
  return {
    settings,
    context:[sla.name, sla.slaConfiguration, profile?.name, profile?.storageConfiguration],
  }
}

/** Re-resolve every reference for both review and submission. No API payload comes from the browser. */
export async function resolvePolicy(read: AzureRead, selection: PolicyDraft) {
  const {kind,name,accountId,vmIds} = selection
  const scope = accountScope(await accounts(read),accountId)
  const [inventory, classic, sla, config] = await Promise.all([
    readVms(read,scope), inventoryRows(read,policyPaths.classic), inventoryRows(read,policyPaths.sla),
    kind === 'classic' ? classicSelection(read,scope,selection) : slaSelection(read,selection),
  ])
  if ([...classic,...sla].some(p => text(p.name).toLowerCase() === name.toLowerCase())) {
    throw new PolicyError('A VM policy with this name already exists.',409)
  }
  const existing = kind === 'classic' ? classic : sla
  const priority = existing.reduce((max,item) => Math.max(max,number(item.priority) ?? 0),existing.length) + 1
  const byId = new Map(inventory.vms.map(item => [text(item.id),item]))
  const machines = vmIds.map(id => {
    const vm = byId.get(id)
    if (!vm) throw new PolicyError('The VM selection changed. Select the machines again.',409)
    const reason = unavailableVm(inventory,vm,kind)
    if (reason) throw new PolicyError(reason,409)
    return vm
  })
  const body = {
    name, description:selection.description || '', isEnabled:selection.enabled,
    tenantId:scope.TenantId, serviceAccountId:scope.ServiceAccountId,
    regions:[...new Set(machines.map(vm => text(vm.regionName)))].map(regionId => ({regionId})),
    backupType:'SelectedItems', selectedItems:{virtualMachines:vmIds.map(id => ({id}))}, excludedItems:{},
    retrySettings:{retryCount:selection.retryCount ?? 3},
    snapshotSettings:{copyOriginalTags:selection.copyTags ?? false,
      applicationAwareSnapshot:selection.applicationAware ?? false,additionalTags:[]},
    ...config.settings,
  }
  return {
    body, priority,
    context:[config.context,machines.map(vm => [vm.id,vm.name,vm.subscriptionId,vm.resourceGroupName,vm.regionName])],
  }
}
