// Open Backup UI v1.5.0
import { loadCloudPolicies } from '../cloud-policies/load'
import type { RecoverySend } from '../server/vbr-recovery'
import type { CatalogJob } from './model'

const providerKeys = new Map([['Aws','aws'], ['Azure','azure'], ['Google','gcp']])

export function isRecordedRun(date: string | null | undefined, now: number): date is string {
  const time = date ? Date.parse(date) : NaN
  return time > 0 && time <= now
}

export async function readCloudRuns(send: RecoverySend, now: number) {
  // Schedule-based policies carry latestRunTime and policyStatus. The SLA collection reports tier compliance only.
  const policies = await loadCloudPolicies(send, 'schedule-based', 'Daily')
  const latest = new Map<string,CatalogJob>()
  for (const policy of policies) {
    const provider = providerKeys.get(policy.provider)
    if (!provider || !isRecordedRun(policy.lastRun, now)) continue
    const previous = latest.get(provider)
    const time = Date.parse(policy.lastRun)
    if (previous && (Date.parse(previous.date) > time || (Date.parse(previous.date) === time && previous.id <= policy.id))) continue
    latest.set(provider, {
      id: policy.id, name: policy.name, date: policy.lastRun, result: policy.result || null,
      href: '/vbr/jobs/cloud-policies/schedule-based/' + encodeURIComponent(policy.id),
    })
  }
  return latest
}
