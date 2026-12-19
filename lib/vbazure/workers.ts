// Open Backup UI v1.6.0
import { number, optionalReadFailure, readAzurePages, record, text } from './collect'
import type { AzureRead } from './model'

export type AzureWorker = {
  id: string; name: string; region: string; regionId: string; status: string; profile: string
  host: string; network: string; subnet: string; size: string; zone: string
}
type Network = {
  name: string; subnet: string; securityGroup: string; subscription: string
  resourceGroup: string; mode: string; privateOnly?: boolean
}
type Profile = { min?: number; max?: number; sizes: { tier: string; size: string }[] }
export type WorkerRegion = {
  id: string; name: string; profile?: Profile; networks: Network[]; workers: string[]
}
type Signal = { state: string; region: string }
export type WorkerReport = {
  workers: AzureWorker[]; regions: WorkerRegion[]; warnings: string[]
  complete: { workers: boolean; profiles: boolean; networks: boolean }
  statistics: { current?: number; running?: number; used?: number; deployed?: number; cycleMs?: number }
  wait: Signal & { averageMs?: number; peakMs?: number }
  quota: Signal
  storage: Signal & { account: string }
}

// The API labels these fields "Min", but the v10 contract is a .NET TimeSpan.
export function workerMilliseconds(value: unknown) {
  const parts = /^(?:(\d+)\.)?(\d{1,2}):([0-5]\d):([0-5]\d)(?:\.(\d{1,7}))?$/.exec(text(value))
  if (!parts || +parts[2] > 23) return undefined
  const seconds = ((Number(parts[1] || 0) * 24 + +parts[2]) * 60 + +parts[3]) * 60 + +parts[4]
  const ms = seconds * 1000 + Number((parts[5] || '').padEnd(7, '0')) / 10000
  return Number.isFinite(ms) && ms < Number.MAX_SAFE_INTEGER ? ms : undefined
}

export function workerDuration(ms?: number) {
  if (ms === undefined) return '—'
  if (ms === 0) return '0 s'
  if (ms < 0.01) return '<0.01 ms'
  if (ms < 1000) return Number(ms.toFixed(2)) + ' ms'
  if (ms < 60_000) return Number((ms / 1000).toFixed(2)) + ' s'
  const total = Math.round(ms / 1000)
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60
  return hours ? hours + ' h ' + minutes + ' min' : minutes + ' min ' + total % 60 + ' s'
}

function count(raw: unknown) {
  const value = number(raw)
  return value !== undefined && Number.isInteger(value) && value >= 0 ? value : undefined
}
const sizes = [
  ['All-purpose', 'virtualMachineSimpleType'], ['Small', 'virtualMachineSmallType'],
  ['Medium', 'virtualMachineMediumType'], ['Large', 'virtualMachineLargeType'], ['Archive', 'virtualMachineArchiveType'],
]

export async function collectWorkers(read: AzureRead): Promise<WorkerReport> {
  async function single(path: string) {
    try { return record(await read('/api/v10/' + path)) }
    catch (error) { optionalReadFailure(error); return record(null) }
  }
  const [instances, profiles, networks, stats, pressure] = await Promise.all([
    readAzurePages(read, '/workers'), readAzurePages(read, '/workers/profiles'),
    readAzurePages(read, '/workers/networkConfiguration'), single('workers/statistics'), single('overview/bottlenecksOverview'),
  ])
  const statistics = {
    current: count(stats.countOfWorkers), running: count(stats.runningWorkers), used: count(stats.usedWorkers),
    deployed: count(stats.deployedWorkers), cycleMs: workerMilliseconds(stats.totalCycleTime),
  }
  const wait = {
    state: text(pressure.workerWaitTimeState), region: text(pressure.workerBottleneckRegion),
    averageMs: workerMilliseconds(pressure.averageWorkersWaitTimeMin), peakMs: workerMilliseconds(pressure.maximumWorkersWaitTimeMin),
  }
  const quota = { state: text(pressure.cpuQuotaState), region: text(pressure.cpuQuotaBottleneckRegion) }
  const storage = { state: text(pressure.storageAccountBottleneckState), region: text(pressure.storageAccountBottleneckRegion),
    account: text(pressure.storageAccountBottleneckName) }
  const warnings: string[] = []
  const hasStatistics = Object.values(statistics).some(value => value !== undefined)
  const hasPressure = !!(wait.state || quota.state || storage.state || wait.averageMs !== undefined || wait.peakMs !== undefined)
  if (!hasStatistics) warnings.push('Worker statistics are unavailable.')
  if (!hasPressure) warnings.push('The appliance did not report bottleneck status.')
  if (!hasStatistics && !hasPressure && [instances, profiles, networks].every(page => !page.complete && !page.items.length)) {
    throw Error('No worker data was returned.')
  }

  const complete = { workers: instances.complete, profiles: profiles.complete, networks: networks.complete }
  const regions = new Map<string, WorkerRegion>()
  function regionFor(rawId: unknown, rawName: unknown) {
    const name = text(rawName)
    const id = text(rawId).toLowerCase() || (name && 'name-' + name.toLowerCase())
    if (!id) return
    const existing = regions.get(id)
    if (existing) return existing
    const region: WorkerRegion = { id, name: name || id, workers: [], networks: [] }
    regions.set(id, region)
    return region
  }
  for (const row of profiles.items) {
    const location = record(row.region)
    const region = regionFor(location.id, location.name)
    if (!region || region.profile) { complete.profiles = false; continue }
    region.profile = {
      min: count(row.minInstances), max: count(row.maxInstances),
      sizes: sizes.flatMap(([tier, field]) => text(row[field]) ? [{tier, size: text(row[field])}] : []),
    }
  }
  for (const row of networks.items) {
    const location = record(row.region), vnet = record(row.virtualNetwork)
    const region = regionFor(location.id || vnet.regionId, location.name)
    if (!region) { complete.networks = false; continue }
    region.networks.push({
      name: text(vnet.name), subnet: text(vnet.subnet), securityGroup: text(record(row.networkSecurityGroup).name),
      subscription: text(row.subscriptionName) || text(row.subscriptionId),
      resourceGroup: text(row.resourceGroup) || text(vnet.resourceGroupName), mode: text(row.configurationType),
      privateOnly: typeof row.forbidPublicIp === 'boolean' ? row.forbidPublicIp : undefined,
    })
  }
  const seen = new Set<string>()
  const workers: AzureWorker[] = []
  for (const row of instances.items) {
    const id = text(row.resourceId)
    if (!id || seen.has(id.toLowerCase())) { complete.workers = false; continue }
    seen.add(id.toLowerCase())
    const region = regionFor(row.regionId, row.region)
    region?.workers.push(id)
    workers.push({
      id, name: text(row.name) || id.split('/').pop() || id, region: region?.name || '', regionId: region?.id || '',
      host: text(row.host), network: text(row.network), subnet: text(row.subnetName),
      size: text(row.instanceType), zone: text(row.availabilityZone), profile: text(row.profile),
      status: text(row.status) || 'Unknown',
    })
  }
  if (!complete.workers) warnings.push('Worker inventory is incomplete.')
  if (!complete.profiles) warnings.push('Some region profiles could not be read.')
  if (!complete.networks) warnings.push('Network configuration is incomplete.')
  return { workers, regions: [...regions.values()].sort((a,b) => a.name.localeCompare(b.name)), complete,
    statistics, wait, quota, storage, warnings }
}
