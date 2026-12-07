// Open Backup UI v1.4.0
import { protectedVbrKinds, vbrScopeLabel } from './inventory'
import { defaults, type Filters, type Row } from '../protected-data/model'
import { types, type Filters as MicrosoftFilters } from '../vbm-protected/model'
import { normalizeVbrPlatform } from '../vbr/platform'

type Query = Pick<URLSearchParams, 'get' | 'getAll'>
const distinct = (values: string[]) => [...new Set(values)]
const coverageOptions = ['Restore points available', 'No restore points', 'Count not reported'] as const
const ageOptions = ['Within threshold', 'Outside threshold', 'No restore points', 'Unknown'] as const
function isOption<T extends string>(options: readonly T[], value: string): value is T {
  return options.some(option => option === value)
}
function choice<T extends string>(value: string | null, options: readonly T[]): T | 'all' {
  return value && isOption(options, value) ? value : 'all'
}

// Most Pulse categories can be expressed by the native platform, type and coverage facets.
// Retain an explicit workload scope when different protected objects share all three.
export function vbrLandingScope(rows: Row[], category: string, subtype: string) {
  if (!vbrScopeLabel(category)) return null
  const kinds = protectedVbrKinds(rows)
  const ids = new Set<string>()
  for (const [id, kind] of kinds) {
    if (kind.category === category && (!subtype || kind.subtype === subtype)) ids.add(id)
  }
  const retained = rows.filter(row => row.points !== null && row.points > 0)
  const scoped = retained.filter(row => ids.has(row.object.id))
  const platforms = distinct(scoped.map(row => row.object.platformName || 'Not reported')).sort()
  const types = distinct(scoped.map(row => row.resourceType)).sort()
  const ambiguous = !ids.size || retained.some(row => !ids.has(row.object.id)
    && platforms.includes(row.object.platformName || 'Not reported') && types.includes(row.resourceType))
  return { platforms, types, onlyIds: ambiguous ? ids : null }
}

export function vbrGridFilters(query: Query, scope: ReturnType<typeof vbrLandingScope>, rows:Row[]=[]): Filters {
  const platforms=scope?.platforms ?? distinct(query.getAll('platform').map(normalizeVbrPlatform))
  const resourceTypes=scope?.types ?? distinct(query.getAll('type').map(type=>{
    if (!/^ExternalPlatformValue\d+$/.test(type)) return type
    const options=rows.filter(row=>!platforms.length || platforms.includes(row.object.platformName || 'Not reported'))
    const known=new Set(options.filter(row=>row.object.type===type).map(row=>row.resourceType))
    const [canonical]=known
    // Only migrate an old filter if it selects exactly the same copies.
    return known.size===1 && !options.some(row=>row.resourceType===canonical && row.object.type!==type) ? canonical : type
  }))
  return {
    query: query.get('q') || '',
    platforms,
    types:resourceTypes,
    coverage: scope ? 'Restore points available' : choice(query.get('coverage'), coverageOptions),
    repository: query.get('repository') || 'all',
    cloudPolicy: query.get('cloudPolicy') || 'all',
    run: choice(query.get('run'), ['Failed', 'Not failed', 'Not reported'] as const),
    issue: choice(query.get('condition'), ['failed', 'noPoints', 'unknown', 'sizeUnknown', 'copies'] as const),
    rpo: distinct(query.getAll('age')).filter(value => isOption(ageOptions, value)),
  }
}

export function microsoftGridFilters(query: Query, legacyIds: string[]): MicrosoftFilters {
  const organizations = distinct(query.getAll('organizationId').filter(Boolean).map(id => id.toLowerCase()))
  if (query.get('unassigned') === '1') organizations.push('')
  return {
    query: query.get('q') || '',
    types: distinct(query.getAll('type')).filter(type => isOption(types, type)),
    organizations: organizations.length ? organizations : legacyIds,
    repository: query.get('repository') || 'all',
    issue: choice(query.get('condition'), ['attention', 'available', 'stale', 'none', 'unknown', 'partial'] as const),
    statuses: distinct(query.getAll('status')).filter(status => isOption(ageOptions, status)),
  }
}

export type GridQueryPatch = Record<string, string | string[] | null>

export function vbrQueryPatch(filters: Filters, preserveLandingScope: boolean): GridQueryPatch {
  return {
    q: filters.query, repository: filters.repository === 'all' ? null : filters.repository,
    cloudPolicy: filters.cloudPolicy === 'all' ? null : filters.cloudPolicy,
    condition: filters.issue === 'all' ? null : filters.issue, run: filters.run === 'all' ? null : filters.run,
    age: filters.rpo,
    ...(preserveLandingScope ? {} : { workload: null, subtype: null, platform: filters.platforms, type: filters.types,
      coverage: filters.coverage === defaults.coverage ? null : filters.coverage }),
  }
}

export function microsoftQueryPatch(filters: MicrosoftFilters): GridQueryPatch {
  return {
    q: filters.query, type: filters.types, status: filters.statuses, organization: null,
    organizationId: filters.organizations.filter(Boolean), unassigned: filters.organizations.includes('') ? '1' : null,
    repository: filters.repository === 'all' ? null : filters.repository,
    condition: filters.issue === 'all' ? null : filters.issue,
  }
}

export function replaceGridQuery(patch: GridQueryPatch) {
  const url = new URL(window.location.href)
  for (const [key, values] of Object.entries(patch)) {
    url.searchParams.delete(key)
    for (const value of Array.isArray(values) ? values : [values]) {
      if (value) url.searchParams.append(key, value)
    }
  }
  window.history.replaceState(null, '', url.pathname + url.search + url.hash)
}
