// Open Backup UI v1.5.0
import { vbrRevisions } from './version-response'

export type VbrRevision = (typeof vbrRevisions)[number]
export const vbrRelease: Record<VbrRevision, string> = {
  '1.3-rev0': '13.0',
  '1.3-rev1': '13.0.1',
  '1.3-rev2': '13.1',
  '1.3-rev3': '13.2',
}

export function supportsVbrRevision(actual: VbrRevision, minimum: VbrRevision) {
  return vbrRevisions.indexOf(actual) <= vbrRevisions.indexOf(minimum)
}

// Only list entire workflows whose required contract changed. The inventory
// catalog, standard job builder and Security Analyzer retain older read paths.
const routeMinimums: Record<string, VbrRevision> = {
  '/vbr/jobs/cloud-policies': '1.3-rev3',
  '/vbr/jobs/native': '1.3-rev3',
  '/vbr/jobs/new/proxmox': '1.3-rev3',
  '/vbr/infrastructure/proxies/new/proxmox': '1.3-rev3',
  '/vbr/inventory/active-directory': '1.3-rev3',
  '/vbr/inventory/providers': '1.3-rev3',
  '/vbr/inventory/register/openstack': '1.3-rev3',
  '/vbr/inventory/register/proxmox': '1.3-rev3',
  '/vbr/inventory/register/virtuozzo': '1.3-rev3',
  '/vbr/inventory/register/unstructured': '1.3-rev1',
  '/settings/identity/users': '1.3-rev1',
  '/settings/identity/applications': '1.3-rev3',
  '/settings/identity/roles': '1.3-rev1',
}

export function minimumVbrRevision(pathname: string): VbrRevision | undefined {
  return Object.entries(routeMinimums).find(([base]) => pathname === base || pathname.startsWith(base + '/'))?.[1]
}
