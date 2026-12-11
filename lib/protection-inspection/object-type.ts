// Open Backup UI v1.5.0
import { protectedType, resourceLabel } from '../protected-data/cloud-types'
import type { Backup, ObjectRecord } from '../protected-data/model'

type Workload = Pick<ObjectRecord, 'backupId' | 'name' | 'path' | 'type' | 'platformName' | 'cloud'>
type Owner = Pick<Backup, 'id' | 'jobType'>

/** VBR can serialize an agent's machine-level backup object as Directory. */
export function inspectionObjectType(object: Workload, backup?: Owner): string {
  const folderPath = /[\\/]|^[a-z]:/i
  if (object.type === 'Directory' && backup && object.backupId === backup.id &&
      !folderPath.test(object.name ?? '') && !folderPath.test(object.path ?? '')) {
    const jobType = backup.jobType ?? ''
    if (object.platformName === 'WindowsPhysical' && /^WindowsAgentBackup(?:ServerPolicy|WorkstationPolicy)?$/.test(jobType)) {
      return 'Windows agent computer'
    }
    if ((object.platformName === 'LinuxPhysical' || object.platformName === 'LinuxPhysicalPpc') &&
        /^LinuxAgentBackup(?:ServerPolicy|WorkstationPolicy)?$/.test(jobType)) {
      return 'Linux agent computer'
    }
  }
  return resourceLabel(protectedType(object))
}
