// Open Backup UI v1.5.0
import { usage, vbmSchema } from '../licensing/model'
import { collection, type Reader } from '../vbm-dashboard/load'
import { jobSchema, kinds, status } from '../vbm-dashboard/model'
import { objectSchema } from '../vbm-protected/model'
import { fieldsFor } from './catalog'
import type { Dataset, M365Source } from './model'

const licenseCounts = vbmSchema.pick({ usedNumber: true, totalNumber: true })
const jobState = jobSchema.pick({ id: true, lastStatus: true })
const protectedIdentity = objectSchema.pick({ id: true, organizationId: true, backedUpOrganizationId: true })
const jobStates = ['Success', 'Warning', 'Failed', 'Running', 'Stopped', 'Other', 'Unknown'] as const
const incompleteTotals = 'Collection is incomplete. Totals may be lower than the full environment.'

export async function loadM365Dataset(read: Reader, source: M365Source, now = new Date()): Promise<Dataset> {
  const base = { fields: fieldsFor(source), fetchedAt: now.toISOString(), sourceName: 'Microsoft 365' }
  if (source === 'm365Licenses') {
    const license = licenseCounts.parse(await read('/v8/License'))
    const { used, total, remaining, percent } = usage(license.usedNumber, license.totalNumber)
    const complete = used !== null && total !== null
    return { ...base, available: used !== null || total !== null, complete, warnings: complete ? [] : ['Usage or entitlement not reported'], rows: [
      { id: 'users', name: 'Microsoft 365 users', status: complete ? 'Reported' : 'Partial evidence', licensed: total, consumed: used, remaining, utilization: percent },
    ] }
  }
  if (source === 'm365Protection') {
    const rows = await Promise.all(kinds.map(async kind => {
      const evidence = await collection(read, `/v8/Protected${kind}`, protectedIdentity,
        row => JSON.stringify([row.organizationId || '', row.backedUpOrganizationId || '', row.id]))
      return { id: kind, name: kind, workloads: evidence.available ? evidence.data.length : null,
        status: evidence.complete ? 'Reported' : evidence.available ? 'Partial evidence' : 'Unavailable' }
    }))
    const complete = rows.every(row => row.status === 'Reported')
    return { ...base, rows, available: rows.some(row => row.workloads !== null), complete, warnings: complete ? [] : [incompleteTotals] }
  }
  const evidence = await collection(read, '/v8/Jobs', jobState, row => row.id)
  const counts = new Map<string, number>()
  for (const job of evidence.data) {
    const value = status(job.lastStatus)
    const group = value === 'Not reported' ? 'Unknown' : jobStates.find(state => state === value) ?? 'Other'
    counts.set(group, (counts.get(group) ?? 0) + 1)
  }
  const rows = jobStates.filter(name => evidence.complete || counts.has(name))
    .map(name => ({ id: name, name, status: name, jobs: counts.get(name) ?? 0 }))
  return { ...base, rows, available: evidence.available, complete: evidence.complete, warnings: evidence.complete ? [] : [incompleteTotals] }
}
