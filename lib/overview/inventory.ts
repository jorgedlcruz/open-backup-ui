// Open Backup UI v1.4.0
import { cloudCategoryId, pulseSectionForCategory, vbrLabels, vbmLabels } from './pulse-filters'
import { cloudProvider, cloudResourceTypes, protectedType, providerLabel } from '../protected-data/cloud-types'
import { normalizeVbrPlatform } from '../vbr/platform'
import { rowsFrom, type ObjectRecord, type Row, type Snapshot } from '../protected-data/model'
import { objectKey, organizationFilterKey, type ObjectType, type ProtectedObject } from '../vbm-protected/model'

export type OverviewPlatform = 'vbr' | 'vbm'
type WorkloadSlice = { id: string; label: string; count: number; href: string }
export type OverviewWorkloadGroup = WorkloadSlice & { platform: OverviewPlatform; children: WorkloadSlice[] }
export type OverviewInventorySource = {
  platform: OverviewPlatform
  status: 'loading' | 'ready' | 'partial' | 'unavailable'
  message?: string
  previousInventoryAt?: string
}
export type InventoryResult = { groups: OverviewWorkloadGroup[]; complete: boolean; message?: string; previousInventoryAt?: string; iaasConfigured?: boolean | null }
export function pulseHasIaas(inventory?: InventoryResult) {
  return inventory?.iaasConfigured === true
}
type Kind = { category: string; subtype: string }
const computerPlatforms: Record<string, string> = {
  WindowsPhysical: 'Windows', LinuxPhysical: 'Linux', LinuxPhysicalPpc: 'Linux on PowerPC',
  MacPhysical: 'macOS', IbmAix: 'IBM AIX', SolarisIntel: 'Solaris (Intel)',
  SolarisSparc: 'Solaris (SPARC)', UnixPhysical: 'Unix', UniversalCdpWindows: 'Windows CDP', UniversalCdpLinux: 'Linux CDP',
}
const platformLabels: Record<string, string> = {
  VMware: 'VMware vSphere', CloudDirector: 'VMware Cloud Director', HyperV: 'Microsoft Hyper-V',
  Nutanix: 'Nutanix AHV', Proxmox: 'Proxmox VE', AWSEC2: 'Amazon EC2', AzureCompute: 'Microsoft Azure', GCE: 'Google Compute Engine',
  MongoDb: 'MongoDB', Iris: 'InterSystems IRIS', ApplicationBackupRepository: 'Application backup repository',
}

const unreported = 'Not reported'
export function vbrKind(object: Pick<ObjectRecord,'platformName'|'type'|'viType'|'cloud'>): Kind {
  const platform = normalizeVbrPlatform(object.platformName) || unreported
  const provider = cloudProvider(platform)
  if (provider) {
    const type = protectedType(object)
    if (type.startsWith(provider + '_') && cloudResourceTypes.includes(type)) return { category: cloudCategoryId(type), subtype: platform }
    return {category:'vbr-iaas-other', subtype:platform}
  }
  if (Object.hasOwn(computerPlatforms, platform)) return { category: 'vbr-computers', subtype: platform }
  if (platform === 'UnstructuredData') return { category: 'vbr-unstructured', subtype: object.viType || object.type || unreported }
  if (platform === 'EntraID') return { category: 'vbr-entra', subtype: object.type || unreported }
  if (['MongoDb', 'Iris', 'ApplicationBackupRepository'].includes(platform)) return { category: 'vbr-applications', subtype: platform }
  if ([object.type, object.viType].some(value => /^(VM|VirtualMachine|Virtual Machine|Instance|EC2Instance)$/i.test(value || '')))
    return { category: 'vbr-vms', subtype: platform }
  return { category: 'vbr-other', subtype: platform === unreported ? object.type || unreported : platform }
}

// Classify the same workload once across retained copies. Conflicting classifications stay visible.
export function protectedVbrKinds(rows: Row[]) {
  const kinds = new Map<string, Kind>()
  for (const { object, points } of rows) {
    if (points === null || points === 0) continue
    const next = vbrKind(object), previous = kinds.get(object.id)
    if (!previous) kinds.set(object.id, next)
    else if (previous.category !== next.category || previous.subtype !== next.subtype) {
      // A copy missing native metadata provides no competing service identity.
      if (previous.subtype === next.subtype && cloudProvider(next.subtype) && [previous.category,next.category].includes('vbr-iaas-other')) {
        if (previous.category === 'vbr-iaas-other') kinds.set(object.id,next)
        continue
      }
      const mixedCloud = pulseSectionForCategory('vbr',previous.category) === 'iaas' && pulseSectionForCategory('vbr',next.category) === 'iaas'
      kinds.set(object.id, { category: previous.category === next.category ? next.category : mixedCloud ? 'vbr-iaas-other' : 'vbr-other', subtype: 'Mixed backup copies' })
    }
  }
  return kinds
}

export function vbrScopeLabel(category: string, subtype?: string) {
  if (!Object.hasOwn(vbrLabels, category)) return ''
  if (!subtype) return vbrLabels[category]
  if (cloudProvider(subtype) && category !== 'vbr-vms') return providerLabel(subtype)
  const label = Object.hasOwn(computerPlatforms, subtype) ? computerPlatforms[subtype]
    : Object.hasOwn(platformLabels, subtype) ? platformLabels[subtype] : subtype
  return label
}

function countsByKind(kinds: Iterable<Kind>) {
  const result = new Map<string, Map<string, number>>()
  for (const { category, subtype } of kinds) {
    let subtypes = result.get(category)
    if (!subtypes) { subtypes = new Map(); result.set(category, subtypes) }
    subtypes.set(subtype, (subtypes.get(subtype) || 0) + 1)
  }
  return result
}

function group(platform: OverviewPlatform, id: string, label: string, counts: Map<string, number>, href: (subtype?: string) => string, subtypeLabel: (id: string) => string): OverviewWorkloadGroup {
  const children = Array.from(counts, ([id, count]) => ({ id, label: subtypeLabel(id), count, href: href(id) }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  return { platform, id, label, count: children.reduce((sum, child) => sum + child.count, 0), children, href: href() }
}

export function vbrInventory(snapshot: Pick<Snapshot,'data'|'backups'|'backupLinks'|'latest'|'objectsComplete'|'previousInventoryAt'>): InventoryResult {
  const rows = rowsFrom(snapshot), kinds = protectedVbrKinds(rows)
  const unknown = new Set(rows.filter(row => row.points === null && !kinds.has(row.object.id)).map(row => row.object.id)).size
  const groups = Array.from(countsByKind(kinds.values()), ([id, counts]) => group('vbr', id, vbrLabels[id], counts, subtype => {
    const query = new URLSearchParams({ workload: id })
    if (subtype !== undefined) query.set('subtype', subtype)
    return '/vbr/protected-data?' + query
  }, subtype => vbrScopeLabel(id, subtype)))
  const notices = []
  if (snapshot.previousInventoryAt) notices.push('VBR could not confirm the new inventory. Showing the Protected Data snapshot from ' + snapshot.previousInventoryAt + '.')
  else if (!snapshot.objectsComplete) notices.push('VBR returned a partial inventory.')
  if (unknown) notices.push(unknown === 1 ? 'One workload has an unknown restore point count.' : `${unknown} workloads have an unknown restore point count.`)
  return { groups, complete: notices.length === 0, message: notices.join(' ') || undefined, previousInventoryAt:snapshot.previousInventoryAt }
}

export function vbmInventory(objects: ProtectedObject[], organizations: { id: string; name?: string | null; backedUpOrganizationId?: string | null }[], incompleteTypes: ObjectType[]): InventoryResult {
  const unique = new Map(objects.map(object => [objectKey(object), object]))
  const organizationsById = new Map<string, string>()
  for (const org of organizations) {
    if (org.name) {
      organizationsById.set(org.id.toLowerCase(), org.name)
      if (org.backedUpOrganizationId) organizationsById.set(org.backedUpOrganizationId.toLowerCase(), org.name)
    }
  }
  const counts = countsByKind(Array.from(unique.values(), object => ({ category: object.type, subtype: organizationFilterKey(object) })))
  const groups = Array.from(counts, ([type, subtypes]) => group('vbm', 'vbm-' + type, vbmLabels[type as ObjectType], subtypes, subtype => {
    const query = new URLSearchParams({ type })
    if (subtype) query.set('organizationId', subtype)
    else if (subtype === '') query.set('unassigned', '1')
    return '/vbm/protected-items?' + query
  }, org => organizationsById.get(org) || organizationsById.get(org.split(':')[0]) || org || 'Organization not reported'))
  return { groups, complete: !incompleteTypes.length,
    message: incompleteTypes.length ? 'Incomplete protected inventory for ' + incompleteTypes.map(type => vbmLabels[type].toLowerCase()).join(', ') + '.' : undefined }
}
