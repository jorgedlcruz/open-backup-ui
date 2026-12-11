// Open Backup UI v1.5.0
import { z } from 'zod'
import type { RecoverySend } from '../server/vbr-recovery'
import { VbrRecoveryError } from '../recovery/error'
import type { CloudPolicy, PolicyKind, ReportingPeriod } from './model'

const tierFields = {
  snapshotStatus: 'Snapshot', replicaStatus: 'Replica', backupStatus: 'Backup', archiveStatus: 'Archive',
  backupCopyStatus: 'Backup copy', indexingStatus: 'Indexing', continuousBackupStatus: 'Continuous backup',
  backupToRepositoryStatus: 'Backup to repository',
} as const
const scheduleFields = {
  dailyScheduleEnabled: 'Daily', weeklyScheduleEnabled: 'Weekly',
  monthlyScheduleEnabled: 'Monthly', yearlyScheduleEnabled: 'Yearly',
} as const
const text = z.string().nullish().transform(value => value || undefined)
const number = z.number().finite().nullish().transform(value => value ?? undefined)
const tier = z.union([z.string(), z.object({ status: z.string(), sla: number })]).nullish()
const policyRow = z.object({
  id: z.string().uuid(), uniqueId: z.string().uuid().nullish(), name: z.string(), policyType: z.string(), isEnabled: z.boolean(),
  appliance: z.object({ name: text, tag: text, type: z.string() }), description: text,
  policyStatus: text, objectStatus: text, latestRunTime: text, nextRunTime: text, latestRunDuration: text,
  protectedInstancesCount: number, excludedItemsCount: number, priority: number, createdBy: text,
  modifiedBy: text, creationTime: text, modificationTime: text, scheduleConfigured: z.boolean().nullish(),
  scheduleOptions: z.record(z.string(), z.boolean().nullish()).nullish(),
  snapshotStatus: tier, replicaStatus: tier, backupStatus: tier, archiveStatus: tier,
  backupCopyStatus: tier, indexingStatus: tier, continuousBackupStatus: tier, backupToRepositoryStatus: tier,
})
const pageSchema = z.object({
  data: z.array(policyRow),
  pagination: z.object({ total: z.number().int().nonnegative(), skip: z.number().int().nonnegative() }),
})
function policy(row: z.infer<typeof policyRow>): CloudPolicy {
  return {
    id: row.id.toLowerCase(), uniqueId: row.uniqueId?.toLowerCase(), name: row.name, description: row.description, workload: row.policyType,
    provider: row.appliance.type, appliance: row.appliance.name || row.appliance.tag || '', enabled: row.isEnabled,
    result: row.policyStatus, syncState: row.objectStatus, lastRun: row.latestRunTime, nextRun: row.nextRunTime,
    lastDuration: row.latestRunDuration, protectedCount: row.protectedInstancesCount, excludedCount: row.excludedItemsCount,
    priority: row.priority, created: row.creationTime, createdBy: row.createdBy, modified: row.modificationTime,
    modifiedBy: row.modifiedBy, scheduleConfigured: row.scheduleConfigured ?? undefined,
    schedule: Object.entries(scheduleFields).filter(([key]) => row.scheduleOptions?.[key]).map(([, label]) => label),
    tiers: Object.entries(tierFields).flatMap(([key, name]) => {
      const value = row[key as keyof typeof tierFields]
      if (!value) return []
      return [{ name, ...(typeof value === 'string' ? { status: value } : value) }]
    }),
  }
}

export async function loadCloudPolicies(send: RecoverySend, kind: PolicyKind, period: ReportingPeriod, id?: string) {
  const collection = kind === 'sla-based' ? 'slaBased' : 'scheduleBased'
  const filters = kind === 'sla-based' ? { slaReportingSettings: { scheduleType: period } } : undefined
  const policies = new Map<string, CloudPolicy>()
  let skip = 0
  for (;;) {
    const raw = await send('/private-api/v1/publicCloud/policies/' + collection, {
      method: 'POST', body: { skip, limit: 200, orderColumn: 'name', orderAsc: true, filters },
    })
    const page = pageSchema.safeParse(raw)
    if (!page.success || page.data.pagination.skip !== skip) throw new VbrRecoveryError('VBR returned an invalid cloud policy page.', 502)
    for (const row of page.data.data) {
      const current = policy(row)
      if (id === current.id) return [current]
      if (policies.has(current.id)) throw new VbrRecoveryError('The cloud policy list changed while loading. Refresh to try again.', 409)
      policies.set(current.id, current)
    }
    skip += page.data.data.length
    if (skip >= page.data.pagination.total) break
    if (!page.data.data.length) throw new VbrRecoveryError('VBR returned an incomplete cloud policy list.', 502)
  }
  if (id) throw new VbrRecoveryError('The selected cloud policy could not be found.', 404)
  return [...policies.values()]
}
