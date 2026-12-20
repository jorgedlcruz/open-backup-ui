// Open Backup UI v1.6.0
import type { AzureClient } from '../server/vbazure'
import { costRegion } from './cost-regions'
import { costRetention } from './cost-retention'
import { isAzureId } from './job-session'
import { costKeys, type AzureCostPolicy, type AzureCostRow, type AzureCosts, type CostComponents } from './costs'
import type { AzureInventory, AzureObject, AzurePolicy } from './model'

type Client = Pick<AzureClient, 'request'>
type Item = Record<string, unknown>
const record = (value: unknown): Item => value && typeof value === 'object' && !Array.isArray(value) ? value as Item : {}
const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const records = (value: unknown) => Array.isArray(value) ? value.map(record) : []
class EstimateIssue extends Error {}

// Only the estimator's input fields are sent back to the same appliance.
// Never accept a policy URL or request body from the browser.
const common = ['priority', 'tenantId', 'serviceAccountId', 'name', 'description', 'retrySettings',
  'policyNotificationSettings', 'isEnabled', 'backupType']
const scheduled = ['dailySchedule', 'weeklySchedule', 'monthlySchedule', 'yearlySchedule', 'healthCheckSchedule']
const database = [...scheduled, 'createPrivateEndpointToWorkloadAutomatically']
const estimateFields = new Map([
  ['/policies/virtualMachines', [...scheduled, 'snapshotSettings']],
  ['/policy/slaBased/virtualMachines', ['slaPolicyNotificationSettings', 'snapshotSettings', 'slaPolicyTemplateId',
    'storagePolicyTemplateId', 'snapshotDestinations']],
  ['/policies/sql', [...database, 'stagingServerId', 'managedStagingServerId', 'authenticationSettings']],
  ['/policies/fileShares', ['enableIndexing', 'dailySchedule', 'weeklySchedule', 'monthlySchedule']],
  ['/policies/cosmosDb', [...database, 'continuousBackupType', 'backupWorkloads', 'defaultBackupAccountId', 'credentialsList']],
  ['/policies/postgresFlexible', database],
])

const selections = {
  subscription: 'subscriptions', tag: 'tags', tagGroup: 'tagGroups', resourceGroup: 'resourceGroups',
  virtualMachine: 'virtualMachines', database: 'databases', sqlServer: 'sqlServers',
  fileShare: 'fileShares', storageAccount: 'storageAccounts', account: 'cosmosDbAccounts', server: 'servers',
}

function required(value: unknown) {
  if (!text(value)) throw new EstimateIssue('The appliance returned an incomplete policy selection.')
  return text(value)
}

function selector(kind: string, value: Item): Item {
  if (kind === 'subscription') return { subscriptionId: required(value.id) }
  if (kind === 'tag') return { name: required(value.name), value: value.value }
  if (kind === 'tagGroup') {
    const group: Item = { name: value.name, tags: records(value.tags).map(tag => selector('tag', tag)) }
    for (const key of ['subscription', 'resourceGroup']) {
      if (value[key]) group[key] = selector(key, record(value[key]))
    }
    return group
  }
  return { id: required(value.id) }
}

function policyItems(items: Item[]) {
  const fields: Record<string, Item[]> = {}
  for (const item of items) {
    if (item.deletedItem) continue
    const entry = Object.entries(selections).find(([key]) => item[key])
    if (!entry) throw new EstimateIssue('An unsupported selection prevented a reliable estimate.')
    const [kind, field] = entry
    fields[field] ??= []
    fields[field].push(selector(kind, record(item[kind])))
  }
  return fields
}

async function request(client: Client, path: string, body?: Item): Promise<Item> {
  const response = await client.request(path, body ? { method: 'POST', body } : {})
  if (!response.ok) {
    await response.body?.cancel()
    throw new EstimateIssue(`The appliance could not estimate this policy (HTTP ${response.status}).`)
  }
  return record(await response.json())
}

async function page(client: Client, path: string, body?: Item) {
  const first = await request(client, path + '?Limit=-1', body)
  if (!Array.isArray(first.results)) throw new EstimateIssue('The appliance returned no estimate records.')
  const items = records(first.results)
  const total = typeof first.totalCount === 'number' ? first.totalCount : items.length
  while (items.length < total) {
    const next = await request(client, path + '?Limit=500&Offset=' + items.length, body)
    const more = records(next.results)
    if (!more.length || next.offset !== items.length) throw new EstimateIssue('The appliance returned an incomplete result.')
    items.push(...more)
  }
  return { items, metadata: record(first.metadata) }
}

function monthly(cost: unknown) {
  const price = record(record(cost).pricePerMonth)
  return price.type === 'Valid' && typeof price.value === 'number' && Number.isFinite(price.value) && price.value >= 0
    ? price.value : null
}

const assumptionLabels = {
  dailyChurnRatio: 'Daily change', dataCompressionRatio: 'Compression', diskOccupiedSizeRatio: 'Disk usage',
}

async function estimate(client: Client, policy: AzurePolicy, inventoryById: ReadonlyMap<string, AzureObject>,
  template: (id: string) => Promise<Item | undefined>): Promise<AzureCostPolicy> {
  const { id, name, type, mode, enabled, path } = policy
  const output: AzureCostPolicy = { id, name, type, mode, enabled, currency: null, rows: [], warnings: [], assumptions: [] }
  const fields = estimateFields.get(path)
  if (!enabled) return { ...output, issue: 'Disabled policy' }
  if (!fields) return { ...output, issue: 'Cost estimation is unavailable for this policy type.' }
  const base = path + '/' + encodeURIComponent(id)
  try {
    const [settings, included, excluded, regions] = await Promise.all([
      request(client, base), page(client, base + '/selectedItems'),
      page(client, base + '/excludedItems'), page(client, base + '/regions'),
    ])
    if (settings.id !== id || !settings.isEnabled) throw new EstimateIssue('The policy changed. Refresh the predictions.')
    const body: Item = {}
    for (const key of [...common, ...fields]) {
      if (settings[key] !== undefined) body[key] = settings[key]
    }
    body.selectedItems = policyItems(included.items)
    body.excludedItems = policyItems(excluded.items)
    body.regions = regions.items.map(region => ({ regionId: required(region.id) }))
    const [{ items, metadata }, sla] = await Promise.all([
      page(client, path + '/estimateCost', body),
      mode === 'SLA' ? template(text(settings.slaPolicyTemplateId)) : undefined,
    ])
    const currency = text(metadata.currencyIsoCode).toUpperCase()
    if (!/^[A-Z]{3}$/.test(currency)) throw new EstimateIssue('The appliance did not identify the currency.')
    output.currency = currency
    output.retention = costRetention(settings, mode, sla, records(metadata.warningGroups))
    output.warnings = records(metadata.warningGroups).map(warning => text(warning.text)).filter(Boolean)
    for (const [field, label] of Object.entries(assumptionLabels)) {
      const ratio = record(metadata.assumptions)[field]
      if (typeof ratio === 'number' && Number.isFinite(ratio)) output.assumptions.push({ label, ratio })
    }
    const selectedRegions = new Map<string, string>()
    for (const selection of included.items) {
      for (const item of Object.values(selection).map(record)) {
        const region = text(item.regionDisplayName) || text(item.regionName) || text(item.regionId)
        if (region && text(item.id)) selectedRegions.set(text(item.id), region)
      }
    }
    const seen = new Set<string>()
    for (const item of items) {
      const hash = text(item.protectedItemHashId)
      if (hash && seen.has(hash)) continue
      if (hash) seen.add(hash)
      const costs: CostComponents = {}
      for (const key of costKeys) {
        const charge = record(item[key])
        if (item[key] && record(charge.pricePerMonth).type !== 'NotApplicable') costs[key] = monthly(charge)
      }
      const object = inventoryById.get(hash)
      const row: AzureCostRow = {
        id: hash || id + ':' + output.rows.length,
        objectId: object?.id,
        name: text(item.name) || 'Unnamed object',
        region: costRegion(selectedRegions.get(hash) || object?.region),
        total: monthly(item.totalPerMonth), costs,
      }
      output.rows.push(row)
    }
    if (!output.rows.length) output.issue = 'The estimator returned no priced resources.'
    const policyTotal = monthly(record(metadata.totals).totalCosts)
    const sum = output.rows.reduce((value, row) => value + (row.total ?? 0), 0)
    if (policyTotal !== null && Math.abs(policyTotal - sum) > Math.max(0.01, output.rows.length * 0.005)) {
      output.issue = 'Object prices cover only part of the policy estimate.'
    }
    return output
  } catch (error) {
    return { ...output, rows: [], issue: error instanceof EstimateIssue ? error.message : 'The appliance could not return a cost estimate.' }
  }
}

export async function collectAzureCosts(client: Client, inventory: Pick<AzureInventory, 'objects' | 'policies' | 'warnings'>): Promise<AzureCosts> {
  const inventoryById = new Map(inventory.objects.map(object => [object.resourceId, object]))
  const unique = new Map(inventory.policies.map(policy => [policy.id, policy]))
  const policies = Array.from(unique.values())
  const estimates: AzureCostPolicy[] = []
  // A template can cover many policies. A missing or unreadable schedule must
  // never prevent the appliance from providing its own estimate.
  const templates = new Map<string, Promise<Item | undefined>>()
  function template(id: string) {
    if (!isAzureId(id)) return Promise.resolve(undefined)
    const key = id.toLowerCase()
    const existing = templates.get(key)
    if (existing) return existing
    const read = request(client, '/policyTemplates/slaTemplate/' + key)
      .then(data => text(data.id).toLowerCase() === key ? record(data.slaConfiguration) : undefined)
      .catch(() => undefined)
    templates.set(key, read)
    return read
  }
  // Estimation can be expensive. Keep simultaneous simulations bounded.
  for (let index = 0; index < policies.length; index += 3) {
    const batch = policies.slice(index, index + 3)
    estimates.push(...await Promise.all(batch.map(policy => estimate(client, policy, inventoryById, template))))
  }
  const warnings = inventory.warnings?.filter(warning => warning.includes('inventory is incomplete'))
  return { estimates, warnings }
}
