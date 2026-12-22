// Open Backup UI v1.6.0
import { number, record, text } from './collect'
import type { AzureCostPolicy, CostRetention } from './costs'

type Settings = Record<string, unknown>

// A review threshold for the UI, never a pricing or eligibility rule. Classic
// snapshots are counts, so do not pretend to know their age in days.
const thresholds = new Map([['hour', 4320], ['day', 180], ['week', 26], ['month', 6], ['year', 1]])

function period(amount: unknown, unit: unknown) {
  const count = number(amount)
  const name = text(unit).toLowerCase().replace(/s$/, '')
  const threshold = thresholds.get(name)
  if (!count || count < 0 || !Number.isInteger(count) || !threshold && name !== 'snapshot') return
  return { label: count + ' ' + name + (count === 1 ? '' : 's'), long: !!threshold && count >= threshold }
}

export function costRetention(policy: Settings, mode: AzureCostPolicy['mode'], template: Settings | undefined,
  warnings: Settings[]): CostRetention {
  const result: CostRetention = { snapshots: [] }
  const sla = mode === 'SLA'
  const archive = sla ? record(record(template?.backup).archive).scheduleEnabled : policy.isArchiveBackupConfigured
  if (typeof archive === 'boolean') result.archiveConfigured = archive
  if (warnings.some(w => w.type === 'SnapshotsRetentionAffectsTrafficCosts' || w.type === 'SnapshotsRetentionAffectsCosts')) {
    result.snapshotWarning = true
  }
  for (const cadence of ['daily', 'weekly', 'monthly', 'yearly']) {
    const title = cadence[0].toUpperCase() + cadence.slice(1)
    const schedule = record(policy[cadence + 'Schedule'])
    const snapshot = record(sla ? record(template?.snapshot)[cadence] : schedule.snapshotSchedule)
    const keep = sla ? snapshot.scheduleEnabled === true && period(snapshot.storeFor, snapshot.storeForUnit)
      : period(snapshot.snapshotsToKeep, 'snapshot')
    if (keep) result.snapshots.push(title + ' · ' + keep.label)
    const backup = record(sla ? record(template?.backup)[cadence] : schedule.backupSchedule)
    const retention = record(backup.retention)
    const window = sla ? backup.scheduleEnabled === true && period(backup.storeFor, backup.storeForUnit)
      : cadence === 'yearly' ? period(schedule.retentionYearsCount, 'years')
      : period(retention.timeRetentionDuration, retention.retentionDurationType)
    if (window && window.long) result.longTermBackup = title + ' · ' + window.label
  }
  return result
}
