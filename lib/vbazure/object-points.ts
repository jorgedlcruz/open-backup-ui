// Open Backup UI v1.6.0
import { families, instant, number, optionalReadFailure, pointKind, readAzurePages, record, text } from './collect'
import type { AzureEvent, AzureInventory, AzureObject, AzurePolicy, AzureRead } from './model'

const filters = {
  virtualMachines: 'VirtualMachineId', sql: 'DatabaseId', fileShares: 'FileShareId',
  'cosmosDb/repository': 'CosmosDbAccountId', 'cosmosDb/continuous': 'CosmosDbAccountId',
  postgresFlexible: 'ServerId', vnets: 'SubscriptionId',
}
type Source = keyof typeof filters
type Row = Record<string, unknown>
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i
const same = (a: unknown, b: string) => !!b && text(a).toLowerCase() === b.toLowerCase()
const flag = (value: unknown) => typeof value === 'boolean' ? value : undefined
const size = (value: unknown) => (number(value) ?? -1) >= 0 ? number(value) : undefined

export type AzureRestorePoint = AzureEvent & {
  source: Source
  state?: string
  destination?: string
  retrieval?: string
  retrievedUntil?: string
  region?: string
  hasOsDisk?: boolean
  indexed?: boolean
  corrupted: boolean
  gfs: string[]
  latestChainBytes?: number
}
export type AzureObjectDetail = {
  object: AzureObject
  points: AzureRestorePoint[]
  policies: AzurePolicy[]
  properties: {label: string; value: string}[]
  warnings: string[]
  asOf: string
}

function familyOf(object: AzureObject) {
  const family = families.find(f => f.key + ':' + object.resourceId === object.id && f.type === object.type)
  if (!family || !/^[\w-]+$/.test(object.resourceId)) throw Error('Invalid protected object.')
  return family
}

async function getProperties(read: AzureRead, object: AzureObject) {
  const family = familyOf(object)
  if (family.key === 'vnet') {
    // A vnet object is a subscription-level inventory row. Its own id differs
    // from the subscriptionId that owns the retained configuration points.
    const page = await readAzurePages(read, '/protectedItem/vnet')
    const matches = page.items.filter(row => same(row.id || row.subscriptionId, object.resourceId))
    if (matches.length !== 1 || !text(matches[0].subscriptionId)) throw Error('Missing virtual network owner.')
    return matches[0]
  }
  const item = record(await read('/api/v10/protectedItem/' + family.key + '/' + encodeURIComponent(object.resourceId)))
  if (!same(item.id, object.resourceId)) throw Error('Protected object changed.')
  return item
}

function propertiesOf(row: Row) {
  const values: [string, string][] = [
    ['Operating system', text(row.osType)], ['VM size', text(row.vmSize)], ['Availability zone', text(row.availabilityZone)],
    ['Storage account', text(record(row.storageAccount).name)], ['SQL server', text(record(row.sqlServer).name)],
    ['SQL server type', text(record(row.sqlServer).serverType)], ['Account type', text(row.accountType)],
    ['Database', text(row.databaseName)], ['Capacity mode', text(row.capacityMode)],
    ['Earliest restorable time', instant(row.earliestRestorableTimestamp) || ''],
    ['Latest restorable time', instant(row.latestRestorableTimestamp) || ''],
    ['Environment', text(row.azureEnvironment)], ['Azure resource ID', text(row.azureId)],
    ['Subscription ID', text(row.subscriptionId) || text(record(row.subscription).id)],
  ]
  return values.flatMap(([label,value]) => value ? [{label,value}] : [])
}

function normalizePoint(row: Row, source:Source, policyId?:string): AzureRestorePoint | null {
  const id = text(row.id), at = instant(row.pointInTime)
  if (!uuid.test(id) || !at) return null
  const corrupted = row.isCorrupted === true || text(row.state).toLowerCase() === 'corrupted'
  return {
    id, source, at, policyId, sessionId: text(row.jobSessionId) || undefined,
    kind: source === 'cosmosDb/continuous' ? 'Continuous' : pointKind(row),
    status: corrupted ? 'failed' : 'retained', corrupted, state: text(row.state) || undefined,
    destination: text(row.backupDestination) || undefined, retrieval: text(row.dataRetrievalStatus) || undefined,
    retrievedUntil: instant(row.retrievedDataExpirationDate), immutableTill: instant(row.immutableTill),
    region: text(row.regionName) || undefined, pointType: text(row.type) || undefined, tier: text(row.accessTier) || undefined,
    sizeBytes: size(row.backupSizeBytes) ?? size(row.sizeInBytes), latestChainBytes: size(row.latestChainSizeBytes),
    indexed: flag(row.indexed), hasOsDisk: flag(row.hasOsDisk),
    gfs: text(row.gfsFlags).split(',').map(s => s.trim()).filter(s => s && s !== 'None'),
  }
}

// Restore operations must re-read the actual point. No browser-supplied source,
// metadata, cache entry, display name or policy membership can authorize it.
export async function readAzureRestorePoint(read:AzureRead, object: AzureObject, pointId:string):Promise<AzureRestorePoint> {
  const family = familyOf(object)
  if (!uuid.test(pointId)) throw Error('Invalid restore point ID.')
  const owner = family.key === 'vnet' ? text((await getProperties(read,object)).subscriptionId) : object.resourceId
  for (const endpoint of family.points) {
    let row:Row
    try {
      row = record(await read('/api/v10/restorePoints/' + endpoint + '/' + encodeURIComponent(pointId)))
    } catch (error) {
      // Cosmos continuous and repository points use distinct collections.
      if (record(error).status === 404 && family.points.length > 1) continue
      throw error
    }
    if (!same(row.id,pointId) || !same(row[family.pointId],owner)) throw Error('Restore point does not belong to this object.')
    const point = normalizePoint(row,endpoint as Source)
    if (!point) throw Error('Invalid restore point metadata.')
    return point
  }
  throw Error('Restore point no longer available.')
}

export async function collectObjectDetail(read:AzureRead, inventory:AzureInventory, item:AzureObject):Promise<AzureObjectDetail> {
  const family = familyOf(item)
  const warnings:string[] = []
  const properties = await getProperties(read,item).catch(error=>{
    optionalReadFailure(error)
    warnings.push('Some source properties could not be retrieved.')
    return record(null)
  })
  const owner = family.key === 'vnet' ? text(properties.subscriptionId) : item.resourceId
  const sessions = new Map(inventory.sessions.map(session=>[session.id.toLowerCase(),session.policyId]))
  const results = owner ? await Promise.all(family.points.map(async endpoint=>{
    const source = endpoint as Source
    // Omit PointInTime and OnlyLatest so all retained generations are queried.
    const page = await readAzurePages(read,'/restorePoints/' + source,{[filters[source]]:owner})
    return {source,...page}
  })) : []
  let complete = !!owner && results.every(page=>page.complete)
  const byId = new Map<string, AzureRestorePoint>()
  for (const page of results) {
    for (const row of page.items) {
      if (!same(row[family.pointId],owner)) { complete = false; continue }
      const point = normalizePoint(row,page.source,sessions.get(text(row.jobSessionId).toLowerCase()))
      if (!point) { complete = false; continue }
      const id = point.id.toLowerCase()
      if (!byId.has(id) || point.corrupted) byId.set(id,point)
    }
  }
  if (!complete) warnings.push('The appliance returned an incomplete restore point history.')
  if (inventory.warnings.some(message=>/policy (inventory|membership)|session history/i.test(message))) {
    warnings.push('Some policy or session links may be missing.')
  }
  const points = [...byId.values()].sort((a,b)=>b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  const protection = [...new Set(points.filter(point=>!point.corrupted).map(point=>point.kind))]
  const object = {...item, pointsComplete:complete, points, protection, tasks:[]}
  const linked = new Set([...item.policyIds, ...points.map(point=>point.policyId)])
  return {object, points, policies:inventory.policies.filter(policy=>linked.has(policy.id)), properties:propertiesOf(properties),
    asOf:new Date().toISOString(),warnings}
}
