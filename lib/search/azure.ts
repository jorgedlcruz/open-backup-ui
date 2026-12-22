// Open Backup UI v1.6.0
import { collectAzureProtectedItems } from '../vbazure/collect'
import { hrefFor, validAzureObjectId } from '../vbazure/links'
import type { AzureRead } from '../vbazure/model'
import { searchable, type SearchFact, type SearchIndex, type SearchItem } from './model'

export async function loadAzureSearch(read: AzureRead, appliance: string): Promise<SearchIndex> {
  const groups = await collectAzureProtectedItems(read)
  const items = new Map<string, SearchItem>()
  let complete = groups.every(group => group.complete)
  for (const group of groups) {
    for (const { object, azureId, subscriptionId } of group.items) {
      if (!validAzureObjectId(object.id)) {
        complete = false
        continue
      }
      const { id, name, resourceId, type, subscription, region, resourceGroup, parentName, lastBackup } = object
      const facts: SearchFact[] = [{ label: 'Azure appliance', value: appliance }]
      if (subscription) facts.push({ label: 'Subscription', value: subscription })
      if (resourceGroup) facts.push({ label: 'Resource group', value: resourceGroup })
      if (region) facts.push({ label: 'Region', value: region })
      if (parentName) facts.push({ label: 'Parent', value: parentName })
      if (lastBackup) facts.push({ label: 'Last backup', value: lastBackup, kind: 'date' })
      items.set(id, {
        key: 'vbazure:object:' + id, type: 'VBAzure Item', id, name, facts,
        url: hrefFor('objects', { object: id }),
        description: [parentName, resourceGroup, region, subscription].filter(Boolean).join(' · ') || resourceId,
        signal: { label: type, tone: 'neutral' },
        terms: searchable([name, id, type, azureId, subscription, subscriptionId, resourceGroup, region,
          parentName, object.osType, object.vmSize, 'Microsoft Azure']),
      })
    }
  }
  if (!items.size && !groups.some(group => group.complete)) throw new Error('Azure appliance inventory is unavailable.')
  const warnings = complete ? [] : ['Some protected objects could not be loaded. Refresh to check their availability again.']
  return { items: [...items.values()], complete, warnings, fetchedAt: new Date().toISOString() }
}
