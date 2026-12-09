// Open Backup UI v1.5.0
import type { McpDataset } from './data-views'

export const extraDatasets: readonly McpDataset[] = [
  {
    platform: 'vbr', name: 'vbr_recent_recoveries', description: 'Recent VBR Recovery Center sessions in the latest page, including results and progress',
    path: '/api/vbr/recovery-center', collection: 'history', moreKey: 'nextSkip',
    fields: 'id name sessionType state result.result result.isCanceled creationTime endTime progressPercent platformName jobId',
  },
  {
    platform: 'vbr', name: 'vbr_mounted_recoveries', description: 'Current VBR recovery mounts and their session states',
    path: '/api/vbr/recovery-center', collection: 'mounts', fields: 'id sessionId kind operation state name backup',
  },
  {
    platform: 'vbm', name: 'vb365_recent_recoveries', description: 'Latest 100 Microsoft 365 Recovery Center sessions, including workload, state and result',
    path: '/api/vbm/recovery?action=sessions&offset=0&limit=100', collection: 'sessions', moreKey: 'hasMore',
    fields: 'id name workload type state result creationTime endTime parentSessionId',
  },
  {
    platform: 'vbm', name: 'vb365_recovery_activity', description: 'Backup and copy jobs currently sharing Microsoft 365 recovery resources',
    path: '/api/vbm/recovery?action=activity', collection: '', singleton: true, moreKey: 'hasMore', fields: 'runningJobs checkedAt',
  },
]
