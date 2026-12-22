// Open Backup UI v1.6.0
import type { AzureEvent, AzureInventory, AzureLicense, AzureObject, AzureOverview, AzurePolicy,
  AzureProtection, AzureRead, AzureSession, AzureStatus } from './model'
import { directRecovery } from './readiness'

type Row = Record<string, unknown>
type Page = { items: Row[]; complete: boolean }
type ReadOptions = { days?: 7 | 30; history?: boolean; readCompleted?: AzureRead }
type Family = { key: string; type: string; pointId: string; points: string[] }
export const families: Family[] = [
  { key: 'virtualMachines', type: 'Virtual machine', pointId: 'resourceHashId', points: ['virtualMachines'] },
  { key: 'sql', type: 'Azure SQL', pointId: 'databaseId', points: ['sql'] },
  { key: 'fileShares', type: 'File share', pointId: 'fileShareId', points: ['fileShares'] },
  { key: 'cosmosDb', type: 'Cosmos DB', pointId: 'accountId', points: ['cosmosDb/repository', 'cosmosDb/continuous'] },
  { key: 'postgresFlexible', type: 'PostgreSQL', pointId: 'serverId', points: ['postgresFlexible'] },
  { key: 'vnet', type: 'Virtual network', pointId: 'subscriptionId', points: ['vnets'] },
]

export function record(value: unknown): Row {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
}
export function rows(value: unknown) { return Array.isArray(value) ? value.map(record) : [] }
export function text(value: unknown) { return typeof value === 'string' ? value.trim() : '' }
export function number(value: unknown) { return typeof value === 'number' && Number.isFinite(value) ? value : undefined }
export function instant(value: unknown) {
  const time = Date.parse(text(value))
  return Number.isFinite(time) && time > 0 ? new Date(time).toISOString() : undefined
}

// A revoked session or a changed source invalidates the entire read. Other
// unavailable endpoints can be reported as partial coverage for this source.
export function optionalReadFailure(error: unknown) {
  const code = record(error).status
  if (code === 401 || code === 409) throw error
  return undefined
}

export function azureStatus(value: unknown): AzureStatus {
  switch (value) {
    case 'Success': return 'success'
    case 'Warning': return 'warning'
    case 'Error': case 'Failure': case 'Failed': case 'Canceled': return 'failed'
    case 'Running': case 'RunningWithError': case 'RunningWithWarning': case 'Pending': case 'Canceling': return 'running'
    default: return 'other'
  }
}

// Page by actual results. An appliance can cap a requested Limit or return a partial final page.
export async function readAzurePages(read: AzureRead, path: string, query: Parameters<AzureRead>[1] = {}): Promise<Page> {
  const items: Row[] = []
  try {
    for (let page = 0; page < 100; page++) {
      const data = record(await read('/api/v10' + path, { ...query, Offset: items.length, Limit: 500 }))
      if (!Array.isArray(data.results) || (data.offset !== undefined && data.offset !== items.length)) break
      const batch = rows(data.results)
      items.push(...batch)
      const total = number(data.totalCount)
      const limit = number(data.limit) ?? 500
      if (total !== undefined ? items.length >= total : limit < 0 || batch.length < limit) return { items, complete: true }
      if (!batch.length) break
    }
  } catch (error) {
    optionalReadFailure(error)
    // Keep successfully read pages. The caller can mark only the affected evidence incomplete.
  }
  return { items, complete: false }
}

async function parallel<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>) {
  let index = 0
  const results: R[] = []
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = index++
      results[current] = await run(items[current])
    }
  }))
  return results
}

// A single SLA policy can emit hundreds of empty time-zone runs daily. Freeze
// the upper bound for all pages, then read disjoint offsets in a small pool.
async function sessionIndex(read: AzureRead, from: string, to: string, concurrency = 4): Promise<Page> {
  const query = { FromUtc: from.replace('.000Z', 'Z'), ToUtc: to.replace(/\.\d+Z$/, 'Z') }
  const get = async (offset: number, limit: number) => {
    const page = record(await read('/api/v10/jobSessions', { ...query, Offset: offset, Limit: limit }))
    if (!Array.isArray(page.results) || (page.offset !== undefined && page.offset !== offset)) return
    return { items: rows(page.results), total: number(page.totalCount) }
  }
  const first = await get(0, 500).catch(optionalReadFailure)
  if (!first) return { items: [], complete: false }
  const { items, total } = first
  if (total === undefined) return readAzurePages(read, '/jobSessions', query)
  if (!items.length || items.length >= total) return { items, complete: items.length === total }
  const stride = items.length
  const pages = Math.min(100, Math.ceil(total / stride))
  const offsets = Array.from({ length: pages - 1 }, (_, i) => (i + 1) * stride)
  const remaining = await parallel(offsets, concurrency, offset => get(offset, stride).catch(optionalReadFailure))
  let complete = true
  for (const page of remaining) {
    if (!page || page.total !== total) complete = false
    if (page) items.push(...page.items)
  }
  return { items, complete: complete && items.length === total }
}

// The two Atlas windows share the same closed UTC week and the live day. Queries
// overlap by one second because FromUtc may be exclusive. Dedupe by session ID below.
async function sessionHistory(read: AzureRead, from: string, to: string, cached?: AzureRead): Promise<Page> {
  if (!cached) return sessionIndex(read, from, to)
  const midnight = Date.parse(to.slice(0, 10) + 'T00:00:00Z')
  const today = new Date(midnight).toISOString()
  const week = new Date(midnight - 6 * 86_400_000).toISOString()
  const bounds = from < week ? [from, week, today, to] : [from, today, to]
  const windows = await Promise.all(bounds.slice(1).map(async (end, index) => {
    const start = new Date(Date.parse(bounds[index]) - 1000).toISOString()
    if (end === to) return sessionIndex(read, start, end, 1)
    const page = await sessionIndex(cached, start, end, 2)
    // A run that crossed midnight can still finish or change status today.
    if (page.items.some(row => azureStatus(row.status) === 'running')) return sessionIndex(read, start, end, 2)
    return page
  }))
  return { items: windows.flatMap(page => page.items), complete: windows.every(page => page.complete) }
}

// V10 returns disabled schedules with default retention settings. Only a reported
// flag overrides the policy summary, which may be all we have for a partial read.
function slaSchedule(group: unknown, periods = ['daily', 'weekly', 'monthly']) {
  const flags = periods.map(period => record(record(group)[period]).scheduleEnabled)
    .filter(flag => typeof flag === 'boolean')
  return flags.length ? flags.includes(true) : undefined
}

function policyKinds(data: Row, template: Row): AzureProtection[] {
  const kinds: AzureProtection[] = []
  const schedules = [data.dailySchedule, data.weeklySchedule, data.monthlySchedule, data.yearlySchedule].map(record)
  const executed = (value: unknown) => !['', 'NeverExecuted', 'Unknown'].includes(text(value))
  if (slaSchedule(template.snapshot) ?? (schedules.some(s => s.snapshotSchedule) || executed(data.snapshotStatus))) kinds.push('Snapshot')
  if (slaSchedule(template.backup) ?? (data.isBackupConfigured || data.targetRepositoryId ||
    schedules.some(s => s.backupSchedule || s.targetRepositoryId) || executed(data.backupStatus))) kinds.push('Backup')
  if (slaSchedule(template.backup, ['archive']) ?? (data.isArchiveBackupConfigured || executed(data.archiveStatus))) kinds.push('Archive')
  if (data.continuousBackupType) kinds.push('Continuous')
  return kinds
}

function policy(data: Row, family: Family, path: string, report: Row, template: Row): AzurePolicy {
  const fallback = [data.snapshotStatus, data.backupStatus, data.archiveStatus].map(azureStatus)
  const order: AzureStatus[] = ['running', 'failed', 'warning', 'success']
  const schedules = ['Snapshot', 'Backup', 'Archive'] as const
  const sla = schedules.flatMap(kind => {
    const detail = record(report[kind.toLowerCase() + 'SlaReport'])
    return detail.status ? [{ kind, status: text(detail.status), percent: number(detail.achievedSlaPercent) }] : []
  })
  return {
    id: text(data.id), name: text(data.name), type: family.type, path,
    mode: path.startsWith('/policy/slaBased/') ? 'SLA' : 'Classic', enabled: data.isEnabled === true,
    description: text(data.description) || undefined, nextRun: instant(data.nextExecutionTime),
    regions: [], protection: policyKinds(data, record(template.slaConfiguration)), objectCount: 0,
    status: order.find(s => fallback.includes(s)) ?? 'other', sla: sla.length ? sla : undefined,
    templateId: text(data.slaPolicyTemplateId) || undefined, storageTemplateId: text(data.storagePolicyTemplateId) || undefined,
  }
}

function makeObject(data: Row, family: Family): AzureObject {
  const resourceId = text(data.id) || text(data.subscriptionId)
  const subscription = text(record(data.subscription).name) || text(data.subscriptionName) || text(data.subscriptionId)
  const sizeGiB = number(data.totalSizeInGB), sizeMiB = number(data.sizeInMb)
  const sizeBytes = sizeGiB !== undefined ? sizeGiB * 1024 ** 3 : sizeMiB !== undefined ? sizeMiB * 1024 ** 2 : undefined
  return {
    id: family.key + ':' + resourceId, resourceId, type: family.type,
    name: text(data.name) || subscription || resourceId,
    subscription, region: text(data.regionName) || text(record(data.region).name),
    resourceGroup: text(record(data.resourceGroup).name) || text(data.resourceGroupName),
    lastBackup: instant(data.lastBackup) ?? instant(data.latestBackup), sizeBytes,
    osType: text(data.osType) || undefined, vmSize: text(data.vmSize) || undefined,
    parentName: text(record(data.sqlServer).name) || text(record(data.storageAccount).name) || undefined,
    points: [], tasks: [], policyIds: [], protection: [], pointsComplete: true, tasksComplete: false,
  }
}

function readLicense(data: Row): AzureLicense | null {
  if (!data.licenseType) return null
  const pool = number(data.instances)
  const categories = ['vms', 'sql', 'fileShare', 'cosmosDb', 'postgresFlexibleServer']
  return {
    type: text(data.licenseType), expires: instant(data.licenseExpires), used: number(data.totalInstancesUses),
    total: pool === 0 && data.licenseType === 'ExternalVbr' ? undefined : pool,
    usage: categories.flatMap((prefix, index) => {
      const used = number(data[prefix + 'InstancesUses'])
      return used === undefined ? [] : [{ type: families[index].type, used }]
    }),
  }
}

function overview(summary: Row, storage: Row, counts: Row, stats: Row): AzureOverview {
  const fields = ['virtualMachines', 'sqlDatabases', 'fileShares']
  return {
    latest: summary.latestSessionsSuccessCount === undefined ? undefined : {
      success: number(summary.latestSessionsSuccessCount) ?? 0, warning: number(summary.latestSessionsWarningCount) ?? 0,
      failed: number(summary.latestSessionsErrorCount) ?? 0, running: number(summary.latestSessionsRunningCount) ?? 0,
    },
    storage: storage.totalUsage === undefined ? undefined : {
      totalBytes: number(storage.totalUsage) ?? 0, hotBytes: number(storage.hotUsage) ?? 0,
      coolBytes: number(storage.coolUsage) ?? 0, archiveBytes: number(storage.archiveUsage) ?? 0,
    },
    workloads: fields.flatMap((key, index) => {
      const total = number(counts[key + 'TotalCount']), protectedCount = number(counts[key + 'ProtectedCount'])
      return total === undefined || protectedCount === undefined ? [] : [{ type: families[index].type, total, protected: protectedCount }]
    }),
    statistics: stats.snapshotsCount === undefined ? undefined : {
      snapshots: number(stats.snapshotsCount) ?? 0, backups: number(stats.backupsCount) ?? 0, archives: number(stats.archivesCount) ?? 0,
    },
  }
}

function sessionKind(type: string): AzureProtection {
  if (/Archive$/.test(type)) return 'Archive'
  if (/Snapshot$/.test(type)) return 'Snapshot'
  if (type === 'CosmosDbConfiguration') return 'Continuous'
  if (/Backup(ToRepository)?$/.test(type)) return 'Backup'
  return 'Other'
}
function toSession(row: Row, names: Map<string, string>): AzureSession | undefined {
  const info = record(row.backupJobInfo)
  const at = instant(row.executionStartTime), id = text(row.id)
  const kind = sessionKind(text(row.type))
  if (!at || !id || kind === 'Other') return
  const objectCount = number(info.protectedInstancesCount)
  // SLA policies also emit empty scheduler runs for every time zone.
  if (objectCount === 0 && info.policyType === 'ProtectionVmPolicy' && row.status === 'Success') return
  const policyId = text(info.policyId) || undefined
  const type = text(row.localizedType) || text(row.type)
  return {
    id, at, type, policyId, kind, objectCount, end: instant(row.executionStopTime),
    name: text(info.policyName) || names.get(policyId ?? '') || type,
    status: azureStatus(row.status), regions: Array.isArray(row.regions) ? row.regions.map(text).filter(Boolean) : [],
  }
}

export function pointKind(data: Row): AzureProtection {
  if (data.type === 'Continuous') return 'Continuous'
  if (/Snapshot/.test(text(data.backupDestination))) return 'Snapshot'
  if (data.accessTier === 'Archive') return 'Archive'
  return 'Backup'
}

function addKind(list: AzureProtection[], kind: AzureProtection) {
  if (!list.includes(kind)) list.push(kind)
}

function protectedItems(read: AzureRead, family: Family) {
  return readAzurePages(read, '/protectedItem/' + family.key)
}

// Search needs the same object identities as Protected Objects, without
// enumerating policies, sessions, restore points or cloud infrastructure.
export async function collectAzureProtectedItems(read: AzureRead) {
  return parallel(families, 3, async family => {
    const page = await protectedItems(read, family)
    return {
      complete: page.complete,
      items: page.items.map(row => ({
        object: makeObject(row, family),
        azureId: text(row.azureId),
        subscriptionId: text(row.subscriptionId) || text(record(row.subscription).id),
      })),
    }
  })
}

// Membership and restore points use the appliance's resource hash, not the display name.
// The network policy is per subscription. Its restore points use subscriptionId as their key.
async function collectFamily(read: AzureRead, family: Family, warn: (message: string) => void, costsOnly = false) {
  const objects = new Map<string, AzureObject>()
  const resources = new Map<string, AzureObject>()
  const policies = new Map<string, AzurePolicy>()
  const network = family.key === 'vnet'
  const inventory = await protectedItems(read, family)
  if (!inventory.complete) warn(family.type + ' inventory is incomplete.')
  for (const row of inventory.items) {
    const item = makeObject(row, family)
    if (!item.resourceId) {
      warn(family.type + ' inventory contains records without an ID.')
      continue
    }
    objects.set(item.id, item)
    for (const id of [item.resourceId, text(row.azureId), network && text(row.subscriptionId)]) {
      if (id) resources.set(id.toLowerCase(), item)
    }
  }
  const paths = network ? ['/policy/vnet'] : ['/policies/' + family.key]
  if (family.key === 'virtualMachines') paths.push('/policy/slaBased/virtualMachines')
  for (const path of paths) {
    let response: Page
    if (network) {
      try {
        const config = record(await read('/api/v10' + path))
        // The appliance returns its unused factory VNet policy even before first configuration.
        const configured = config.isEnabled || config.targetRepositoryId || config.autoDiscoverSubscriptions
          || rows(config.additionalProtectedResources).length || rows(config.autoDiscoveredProtectedResources).length
          || objects.size || (number(config.usn) ?? 0) > 0
        response = { items: config.id && configured ? [config] : [], complete: true }
      } catch (error) {
        optionalReadFailure(error)
        response = { items: [], complete: false }
      }
    } else {
      response = await readAzurePages(read, path)
    }
    const label = path.startsWith('/policy/slaBased/') ? 'SLA' : family.type
    if (!response.complete) warn(label + ' policy inventory is incomplete.')
    if (!response.items.length) continue
    const reports = new Map<string, Row>(), templates = new Map<string, Row>()
    if (!costsOnly && path.startsWith('/policy/slaBased/')) {
      const report = await readAzurePages(read, path + '/slaReport')
      if (!report.complete) warn('SLA compliance results are incomplete.')
      for (const item of report.items) reports.set(text(item.id), item)
      const definitions = await readAzurePages(read, '/policyTemplates/slaTemplate')
      if (!definitions.complete) warn('SLA template details are incomplete.')
      for (const item of definitions.items) templates.set(text(item.id), item)
    }
    const members = new Map<string, Set<string>>()
    for (const row of response.items) {
      const id = text(row.id)
      if (!id) { warn(label + ' policy inventory is incomplete.'); continue }
      if (policies.has(id)) continue
      const template = templates.get(text(row.slaPolicyTemplateId)) ?? {}
      const job = policy(row, family, path, reports.get(id) ?? {}, template)
      job.templateName = text(template.name) || undefined
      policies.set(id, job)
      members.set(id, new Set())
    }
    if (costsOnly) continue
    const join = (policyId: string, resourceId: string) => {
      if (!resourceId || !members.has(policyId)) return
      const key = resourceId.toLowerCase()
      members.get(policyId)?.add(key)
      const item = resources.get(key)
      if (item && !item.policyIds.includes(policyId)) item.policyIds.push(policyId)
    }
    if (network) {
      for (const item of objects.values()) join(text(response.items[0].id), item.resourceId)
    } else if (family.key === 'postgresFlexible') {
      // The PostgreSQL API exposes membership only on individual policies.
      for (const id of members.keys()) {
        const page = await readAzurePages(read, path + '/' + encodeURIComponent(id) + '/protectedItems')
        if (!page.complete) warn(label + ' policy membership is incomplete.')
        for (const row of page.items) join(id, text(row.resourceId))
      }
    } else {
      const page = await readAzurePages(read, path + '/protectedItems')
      if (!page.complete) warn(label + ' policy membership is incomplete.')
      for (const row of page.items) join(text(row.policyId), text(row.resourceId))
    }
    for (const [id, ids] of members) {
      const job = policies.get(id)!
      job.objectCount = ids.size
      const regions = new Set<string>()
      for (const resourceId of ids) {
        const item = resources.get(resourceId)
        if (!item) {
          warn(label + ' policy membership contains resources outside the protected inventory.')
          continue
        }
        if (item.region) regions.add(item.region)
      }
      job.regions = [...regions].sort()
    }
  }
  return { family, policies, objects, resources, complete: inventory.complete }
}
// Scheduled prices need inventory and policy IDs, but no session or restore-point history.
export async function collectAzureCostInputs(read: AzureRead) {
  const warnings = new Set<string>()
  const groups = await parallel(families, 3, family => collectFamily(read, family, message => warnings.add(message), true))
  return {
    policies: groups.flatMap(group => [...group.policies.values()]),
    objects: groups.flatMap(group => [...group.objects.values()]),
    warnings: [...warnings],
  }
}

type Group = Awaited<ReturnType<typeof collectFamily>>

async function collectPoints(read: AzureRead, group: Group, sessions: Map<string, AzureSession>, start: string, asOf: number, warn: (message: string) => void) {
  const { family, objects, resources } = group
  if (!objects.size) return
  for (const item of objects.values()) item.retained = {count:0, corrupted:0, byKind:{}, gfs:[]}
  const seen = new Map<string,boolean>()
  for (const endpoint of family.points) {
    const page = await readAzurePages(read, '/restorePoints/' + endpoint)
    if (!page.complete) {
      warn(family.type + ' restore point history is incomplete.')
      for (const item of objects.values()) item.pointsComplete = false
    }
    for (const row of page.items) {
      const item = resources.get(text(row[family.pointId]).toLowerCase())
      if (!item) {
        warn(family.type + ' restore points include unmatched resources.')
        continue
      }
      const id = text(row.id), at = instant(row.pointInTime)
      if (!id || !at) {
        item.pointsComplete = false
        warn(family.type + ' restore points include records without an ID or date.')
        continue
      }
      const key = item.id + ':' + id.toLowerCase()
      const corrupted = row.isCorrupted === true || text(row.state).toLowerCase() === 'corrupted'
      if (seen.has(key)) {
        if (seen.get(key)!==corrupted) {
          item.pointsComplete=false
          warn(family.type + ' restore points include conflicting corruption flags.')
        }
        continue
      }
      seen.set(key,corrupted)
      const sessionId = text(row.jobSessionId) || undefined
      const session = sessionId ? sessions.get(sessionId) : undefined
      const kind = endpoint==='cosmosDb/continuous' ? 'Continuous' : pointKind(row)
      const event: AzureEvent = {
        id, at, kind, sessionId, policyId: session?.policyId, status: corrupted ? 'failed' : 'retained',
        message: corrupted ? 'Corrupted' : undefined,
        pointType: text(row.type) || undefined, tier: text(row.accessTier) || undefined,
        sizeBytes: number(row.backupSizeBytes) ?? number(row.sizeInBytes), immutableTill: instant(row.immutableTill),
      }
      // Each bulk feed contains the entire retained chain. Preserve its totals
      // and latest usable generation without shipping older rows to Atlas.
      const retained = item.retained!
      if (corrupted) retained.corrupted++
      else {
        addKind(item.protection, kind)
        retained.count++
        retained.byKind[kind] = (retained.byKind[kind] ?? 0) + 1
        const gfs = text(row.gfsFlags).split(',').map(s=>s.trim()).filter(s=>s && s !== 'None')
        for (const flag of gfs) if (!retained.gfs.includes(flag)) retained.gfs.push(flag)
        if (!retained.latest || at > retained.latest.at || !retained.direct || at > retained.direct.at) {
          const candidate = {
            ...event, gfs, corrupted, source: endpoint as NonNullable<typeof retained.latest>['source'],
            state: text(row.state) || undefined, destination: text(row.backupDestination) || undefined,
            retrieval: text(row.dataRetrievalStatus) || undefined, retrievedUntil: instant(row.retrievedDataExpirationDate),
            hasOsDisk: typeof row.hasOsDisk === 'boolean' ? row.hasOsDisk : undefined,
            indexed: typeof row.indexed === 'boolean' ? row.indexed : undefined,
          }
          if (!retained.latest || at>retained.latest.at) retained.latest=candidate
          if ((!retained.direct || at>retained.direct.at) && directRecovery(candidate,asOf)) retained.direct=candidate
        }
      }
      if (at >= start) item.points.push(event)
    }
  }
}

function taskEvents(row: Row, session: AzureSession): AzureEvent[] {
  return rows(row.runs).flatMap((run, index) => {
    const at = instant(run.startTime)
    if (!at) return []
    const sessionId = text(run.jobSessionId) || session.id
    const rates = record(run.rates)
    return [{
      id: [sessionId, at, index].join(':'), sessionId, at, kind: session.kind, policyId: session.policyId,
      status: azureStatus(run.status), message: text(run.status) || undefined,
      sizeBytes: number(rates.transferredDataBytes) ?? number(rates.processedDataBytes),
    }]
  })
}

async function collectTasks(read: AzureRead, groups: Group[], sessions: AzureSession[], options: ReadOptions, warn: (message: string) => void) {
  const tasks = new Map<AzureObject, Map<string, AzureEvent>>()
  const policyGroups = new Map<string, Group>()
  for (const group of groups) {
    for (const id of group.policies.keys()) policyGroups.set(id, group)
    for (const item of group.objects.values()) tasks.set(item, new Map())
  }
  const maximum = 2000
  const relevant = sessions.filter(s => s.objectCount !== 0 || s.status === 'running')
  const candidates = relevant.slice(0, maximum)
  const uncertain = new Set<Group>()
  const groupFor = (session: AzureSession) => session.policyId ? policyGroups.get(session.policyId) : undefined
  function incomplete(session: AzureSession) {
    const owner = groupFor(session)
    if (owner) uncertain.add(owner)
    else for (const group of groups) uncertain.add(group)
    session.tasksComplete = false
  }
  if (candidates.length < relevant.length) {
    for (const session of relevant.slice(maximum)) incomplete(session)
    warn('Object session detail is limited to the latest ' + maximum + ' runs in this window.')
  }
  let missing = 0
  const deadline = Date.now() + 90_000
  await parallel(candidates, 6, async session => {
    if (Date.now() >= deadline) {
      incomplete(session)
      warn('Object session collection reached its time limit. Refresh to continue from cached runs.')
      return
    }
    const owner = groupFor(session)
    const readSession = session.end && session.status !== 'running' ? options.readCompleted ?? read : read
    const page = await readAzurePages(readSession, '/jobSessions/' + encodeURIComponent(session.id) + '/protectedItems')
    session.tasksComplete = page.complete && (session.objectCount === undefined || page.items.length >= session.objectCount)
    for (const row of page.items) {
      const resource = record(row.resource)
      const id = text(resource.id).toLowerCase()
      const matches = (owner ? [owner] : groups).flatMap(group => {
        const item = group.resources.get(id) ?? (group.family.key === 'vnet' ? group.resources.get(text(resource.subscriptionId).toLowerCase()) : undefined)
        return item ? [item] : []
      })
      const events = taskEvents(row, session)
      if (matches.length !== 1 || !events.length || events.length < rows(row.runs).length) session.tasksComplete = false
      if (matches.length !== 1) continue
      const bucket = tasks.get(matches[0])!
      for (const event of events) bucket.set(event.id, event)
    }
    if (!session.tasksComplete) {
      missing++
      incomplete(session)
    }
  })
  if (missing) warn('Object-level evidence is incomplete for ' + missing + (missing === 1 ? ' session.' : ' sessions.'))
  for (const group of groups) {
    for (const item of group.objects.values()) {
      item.tasks = [...tasks.get(item)!.values()].sort((a, b) => b.at.localeCompare(a.at))
      item.tasksComplete = !uncertain.has(group)
    }
  }
}

export async function collectAzureInventory(read: AzureRead, options: ReadOptions = {}): Promise<AzureInventory> {
  const asOf = new Date().toISOString()
  const from = new Date(asOf)
  from.setUTCHours(0, 0, 0, 0)
  from.setUTCDate(from.getUTCDate() + 1 - (options.days ?? 30))
  const start = from.toISOString()
  const warnings = new Set<string>()
  const warn = (message: string) => { warnings.add(message) }
  async function single(path: string, label: string, query?: Parameters<AzureRead>[1]): Promise<Row> {
    try {
      return record(await read('/api/v10/' + path, query))
    } catch (error) {
      optionalReadFailure(error)
      warn(label + ' is unavailable.')
      return {}
    }
  }
  const reports = [
    ['license', 'License information'], ['overview/sessionsSummary', 'Session summary'],
    ['overview/storageUsage', 'Storage usage'], ['overview/protectedWorkloads', 'Coverage'],
    ['overview/statistics', 'Policy statistics'], ['workers/statistics', 'Worker statistics'],
    ['overview/bottlenecksOverview', 'Worker bottleneck information'],
  ]
  const [groups, jobPage, [license, summary, storage, counts, statistics, workers, pressure]] = await Promise.all([
    parallel(families, 3, family => collectFamily(read, family, warn)),
    sessionHistory(read, start, asOf, options.readCompleted),
    parallel(reports, 2, ([path, label]) => single(path, label, ['overview/protectedWorkloads', 'overview/statistics'].includes(path) ? { PeriodFlag: 'Day' } : undefined)),
  ])
  if (!groups.some(group => group.complete) && !jobPage.complete && !license.licenseType && !summary.latestSessionsSuccessCount) {
    throw new Error('Azure appliance inventory is unavailable. Check the connection and account permissions.')
  }
  const policies = groups.flatMap(group => [...group.policies.values()])
  const objects = groups.flatMap(group => [...group.objects.values()])
  const names = new Map(policies.map(job => [job.id, job.name]))
  const bySession = new Map<string, AzureSession>()
  for (const row of jobPage.items) {
    const session = toSession(row, names)
    if (session && session.at >= start) bySession.set(session.id, session)
  }
  const sessions = [...bySession.values()].sort((a, b) => b.at.localeCompare(a.at))
  const latest = new Map<string, AzureSession>()
  for (const session of sessions) {
    if (session.policyId && !latest.has(session.policyId)) latest.set(session.policyId, session)
  }
  for (const job of policies) {
    const last = latest.get(job.id)
    if (last) {
      job.lastRun = last.at
      job.status = last.status
    }
  }
  if (!jobPage.complete) warn('Job session history is incomplete.')
  await parallel(groups, 3, group => collectPoints(read, group, bySession, start, Date.parse(asOf), warn))
  if (options.history && objects.length) await collectTasks(read, groups, sessions, options, warn)
  for (const item of objects) {
    // Keep at most one fallback when the latest retained point needs retrieval
    // or cannot restore the whole object. Avoid duplicating the normal case.
    if (item.retained?.direct && item.retained.direct === item.retained.latest) delete item.retained.direct
    item.points.sort((a, b) => b.at.localeCompare(a.at))
    if (!jobPage.complete) item.tasksComplete = false
  }
  const dashboard = overview(summary, storage, counts, statistics)
  if (workers.countOfWorkers !== undefined || pressure.workerWaitTimeState) {
    dashboard.workers = {
      total: number(workers.countOfWorkers), running: number(workers.runningWorkers), used: number(workers.usedWorkers),
      deployed: number(workers.deployedWorkers), waitState: text(pressure.workerWaitTimeState) || undefined,
      averageWait: text(pressure.averageWorkersWaitTimeMin) || undefined, maximumWait: text(pressure.maximumWorkersWaitTimeMin) || undefined,
      region: text(pressure.workerBottleneckRegion) || undefined, cpuQuota: text(pressure.cpuQuotaState) || undefined,
      storageState: text(pressure.storageAccountBottleneckState) || undefined,
    }
  }
  return { asOf, policies, objects, sessions, license: readLicense(license), overview: dashboard, warnings: [...warnings] }
}
