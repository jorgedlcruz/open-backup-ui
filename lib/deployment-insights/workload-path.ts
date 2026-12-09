// Open Backup UI v1.5.0
export const deploymentPaths=['vmware','hyperv','agent','file','objectStorage','entraTenant','entraLogs','entraCopy','fileCopy','backupCopy','other'] as const
export type DeploymentPath = typeof deploymentPaths[number]

// VBR job definitions determine the data mover. A copy operates on retained
// backups even when its job type names the platform of the original workload.
export function deploymentPath(job:{type?:string|null;platform?:string|null}):DeploymentPath {
  const type=(job.type || '').toLowerCase()
  switch (type) {
    case 'vspherebackup': case 'vspherereplica': case 'clouddirectorbackup': case 'vcfautomationbackup': return 'vmware'
    case 'hypervbackup': case 'hypervreplica': return 'hyperv'
    case 'filebackup': return 'file'
    case 'objectstoragebackup': return 'objectStorage'
    case 'filebackupcopy': case 'objectstoragebackupcopy': return 'fileCopy'
    case 'entraidtenantbackup': return 'entraTenant'
    case 'entraidauditlogbackup': return 'entraLogs'
    case 'entraidtenantbackupcopy': case 'entraidauditlogbackupcopy': return 'entraCopy'
    case 'vspherebackupcopy': case 'hypervbackupcopy': case 'legacybackupcopy': case 'backupcopy': return 'backupCopy'
    case '': case 'unknown':
      if (job.platform === 'VMware') return 'vmware'
      if (job.platform === 'Hyper-V') return 'hyperv'
      return 'other'
    default:
      return /^(windows|linux|mac|unix|aix|solaris)agentbackup(serverpolicy|workstationpolicy)?$/.test(type) ? 'agent' : 'other'
  }
}

// Some historical task owners are absent from the current job catalog.
// BackupJob alone cannot distinguish a VM, tenant or unstructured backup.
export function historicalPath(sessions:{sessionType?:string|null}[]):DeploymentPath {
  const paths=new Set<DeploymentPath>()
  for (const session of sessions) {
    switch (session.sessionType) {
      case 'AgentBackup': case 'EndpointBackup': case 'AgentOperationBackupNow': case 'AgentOperationActiveFull': paths.add('agent'); break
      case 'UnstructuredDataBackupCopy': paths.add('fileCopy'); break
      case 'BackupCopyJob': paths.add('backupCopy'); break
      default: return 'other'
    }
  }
  return paths.size===1 ? [...paths][0] : 'other'
}
