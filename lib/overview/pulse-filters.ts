// Open Backup UI v1.5.0
import type { HistorySource } from './history'

import type { ObjectType } from '../vbm-protected/model'
import { cloudResourceTypes, resourceLabel } from '../protected-data/cloud-types'

export const cloudCategoryId = (type:string) => 'vbr-' + type.toLowerCase().replace('_', '-')
export type PulseSection = 'datacenter' | 'vbm' | 'iaas'
export function pulseSectionForCategory(platform:HistorySource, category?:string):PulseSection {
  if (platform === 'vbm') return 'vbm'
  return category && /^vbr-(aws|azure|google|iaas)-/.test(category) ? 'iaas' : 'datacenter'
}
export function pulseSectionLabel(section:PulseSection | 'vbr') {
  return section === 'vbm' ? 'Microsoft 365' : section === 'iaas' ? 'IaaS' : 'Datacenter'
}
export function pulsePlatformOptions(configured:readonly HistorySource[], hasIaas:boolean): (PulseSection | 'vbr')[] {
  if (!hasIaas || !configured.includes('vbr')) return [...configured]
  return (['datacenter','vbm','iaas'] as const).filter(s=>s !== 'vbm' || configured.includes('vbm'))
}

export const vbrLabels: Record<string, string> = {
  'vbr-vms': 'Virtual machines',
  'vbr-computers': 'Computers',
  'vbr-unstructured': 'Unstructured data',
  'vbr-entra': 'Microsoft Entra ID',
  'vbr-applications': 'Applications',
  ...Object.fromEntries(cloudResourceTypes.map(type=>[cloudCategoryId(type),resourceLabel(type)])),
  'vbr-iaas-other': 'Other IaaS workloads',
  'vbr-other': 'Other datacenter workloads',
}
export const vbmLabels: Record<ObjectType, string> = { User: 'Users', Group: 'Groups', Site: 'Sites', Team: 'Teams' }

export const pulseCategoryOptions: { id: string; label: string; platform: HistorySource }[] = [
  ...Object.entries(vbrLabels).map(([id,label])=>({id,label,platform:'vbr' as const})),
  ...Object.entries(vbmLabels).map(([type,label])=>({id:'vbm-' + type,label,platform:'vbm' as const})),
]

export interface PulseFilters {
  platforms: HistorySource[]
  // The original URL tokens distinguish a VBR-wide link from a selected VBR section.
  sections?: string[]
  hasIaas?: boolean
  categories: string[]
  allPlatforms: boolean
  allCategories: boolean
}
export const historyPeriods = [1, 7, 14, 30] as const
type Query = Pick<URLSearchParams,'get'>
const values = (query:Query,key:string) => [...new Set((query.get(key) || '').split(',').filter(Boolean))]
export function readPulseFilters(query:Query, configured:readonly HistorySource[], hasIaas?:boolean): PulseFilters {
  const source = values(query,'source')
  const category = values(query,'category')
  const sections = source.filter(s=>s==='vbm' ? configured.includes('vbm') :
    configured.includes('vbr') && (s==='vbr' || s==='datacenter' || (s==='iaas' && hasIaas!==false)))
  const platforms = configured.filter(id => !source.length || sections.includes(id) ||
    (id==='vbr' && sections.some(s=>s==='datacenter' || s==='iaas')))
  const inScope = (id:string,platform:HistorySource) => platforms.includes(platform) &&
    (!source.length || sections.includes(platform) || sections.includes(pulseSectionForCategory(platform,id)))
  const allowed = pulseCategoryOptions.filter(option => inScope(option.id,option.platform) &&
    (hasIaas!==false || pulseSectionForCategory(option.platform,option.id)!=='iaas')).map(option=>option.id)
  // Preserve explicit unknown/future IDs for an eligible source. A stale link must never widen the query.
  const categories = category.length ? category.filter(id=>platforms.some(source=>id.startsWith(source + '-') && inScope(id,source))) : allowed
  return {platforms, sections, hasIaas, categories, allPlatforms:!source.length, allCategories:!category.length}
}

// Empty means unrestricted for this source, so Microsoft 365 job runs with no
// reported object type stay visible alongside a restricted VBR selection.
export function pulseActivityCategories(filters:PulseFilters, source:HistorySource):string[] {
  if (!filters.allCategories) return filters.categories.filter(id=>id.startsWith(source+'-'))
  const selection=filters.sections ?? filters.platforms
  if (source==='vbr' && !filters.allPlatforms && !selection.includes('vbr') &&
    selection.includes('datacenter') !== selection.includes('iaas')) {
    return filters.categories.filter(id=>id.startsWith('vbr-'))
  }
  return []
}
export function matchesPulseCategory(filters:PulseFilters, source:HistorySource, category?:string) {
  if (!filters.platforms.includes(source)) return false
  if (!filters.allCategories) return !!category && filters.categories.includes(category)
  const sections=filters.sections ?? filters.platforms
  return filters.allPlatforms || sections.includes(source) || source==='vbr' &&
    (sections.includes('datacenter') && sections.includes('iaas') || !!category && sections.includes(pulseSectionForCategory(source,category)))
}

export function pulseDataPlatforms(filters:PulseFilters) {
  return filters.platforms.filter(source=>filters.allCategories || filters.categories.some(id=>id.startsWith(source + '-')))
}

export function togglePulseOption(options:readonly string[], current:readonly string[], all:boolean, option:string|null): string|null {
  if (!option) return null
  if (!options.includes(option)) return all ? null : current.join(',') || null
  const next = all ? [option] : current.includes(option) ? current.filter(id=>id !== option) : [...current,option]
  return next.length ? next.join(',') : null
}

export function selectedPulsePlatforms(filters:PulseFilters, hasIaas:boolean): string[] {
  const selected=filters.sections ?? filters.platforms
  return hasIaas ? selected.flatMap(s=>s==='vbr' ? ['datacenter','iaas'] : [s]) : selected.map(s=>s==='datacenter' ? 'vbr' : s)
}
export function changePulsePlatform(filters:PulseFilters, configured:readonly HistorySource[], option:string|null, hasIaas=false) {
  const options=pulsePlatformOptions(configured,hasIaas)
  const source = togglePulseOption(options,selectedPulsePlatforms(filters,hasIaas),filters.allPlatforms,option)
  const next = readPulseFilters(new URLSearchParams(source ? {source} : {}),configured,hasIaas)
  const allowed = filters.categories.filter(category=>matchesPulseCategory(next,category.startsWith('vbm-') ? 'vbm' : 'vbr',category))
  return {source, category: filters.allCategories || !allowed.length ? null : allowed.join(','), subtype:null,type:null}
}

export function pulseHref(path:string, filters?:PulseFilters, extras:Record<string,string|null|undefined>={}) {
  const params = new URLSearchParams()
  if (filters && !filters.allPlatforms) params.set('source',(filters.sections ?? filters.platforms).join(',') || 'unavailable')
  if (filters && !filters.allCategories) params.set('category',filters.categories.join(',') || 'unavailable')
  const narrowsScope = ['source','category'].some(key=>Object.hasOwn(extras,key) && extras[key] !== undefined && extras[key] !== params.get(key))
  if (filters && narrowsScope) {
    params.set('scope', params.toString())
  }
  for (const [key,value] of Object.entries(extras)) {
    if (value != null) params.set(key,value)
    else params.delete(key)
  }
  return params.size ? path + '?' + params : path
}

export function pulseBackHref(query: Query, configured: readonly HistorySource[]) {
  const parent = query.get('scope')
  const filters = readPulseFilters(parent === null ? query : new URLSearchParams(parent), configured)
  const group=query.get('workloadGroup')
  return pulseHref('/overview', filters, {days:query.get('days'),mode:query.get('mode'),workloadGroup:group && ['datacenter','iaas','vbm'].includes(group) ? group : null})
}
