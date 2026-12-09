// Open Backup UI v1.5.0
import type { BottleneckStage, DeploymentPath } from '@/lib/deployment-insights/model'

type Translate = (source: string) => string

export function workloadName(path: DeploymentPath, t: Translate): string {
  switch (path) {
    case 'vmware': return t('VMware vSphere')
    case 'hyperv': return t('Microsoft Hyper-V')
    case 'agent': return t('Agent computers')
    case 'file': return t('File shares')
    case 'objectStorage': return t('Object storage')
    case 'entraTenant': return t('Entra ID directory')
    case 'entraLogs': return t('Entra ID logs')
    case 'entraCopy': return t('Entra ID backup copy')
    case 'fileCopy': return t('Unstructured data copy')
    case 'backupCopy': return t('Backup copy')
    case 'other': return t('Other workloads')
  }
}

export function pathDescription(path: DeploymentPath, t: Translate): string {
  switch (path) {
    case 'vmware': return t('VMware proxies read virtual disks and send the data to the backup repository.')
    case 'hyperv': return t('Hyper-V processes VM backups on the host or through an off-host proxy.')
    case 'agent': return t('In a standard agent backup the protected computer reads and sends its own data. Storage snapshot integration can use a general-purpose proxy.')
    case 'file':
    case 'objectStorage': return t('A general-purpose proxy scans the source. The cache repository tracks changes, and the proxy transfers changed data to the backup repository.')
    case 'entraTenant': return t('The backup server processes tenant directory data and writes it to the Entra ID PostgreSQL repository.')
    case 'entraLogs': return t('The backup server retrieves audit and sign-in logs. A cache tracks changes, and a log repository stores the backup.')
    case 'entraCopy':
    case 'backupCopy':
    case 'fileCopy': return t('The copy job reads an existing backup and writes it to its secondary destination.')
    case 'other': return t('VBR reports session results for this workload. Open a session to identify its processing components.')
  }
}

export function pathStages(path: DeploymentPath, t: Translate): {stage:BottleneckStage, label:string}[] {
  let source = t('Source'), worker = '', target = t('Backup repository')
  switch (path) {
    case 'vmware': source = t('Virtual disks'); worker = t('VMware proxy'); break
    case 'hyperv': source = t('Virtual disks'); worker = t('Hyper-V proxy'); break
    case 'agent': source = t('Agent computer'); target = t('Backup target'); break
    case 'file': source = t('File share'); worker = t('General-purpose proxy'); break
    case 'objectStorage': source = t('Object storage'); worker = t('General-purpose proxy'); break
    case 'entraTenant': source = t('Entra ID directory'); worker = t('Backup server'); target = t('PostgreSQL repository'); break
    case 'entraLogs': source = t('Entra ID logs'); worker = t('Backup server'); target = t('Log repository'); break
    case 'entraCopy':
    case 'backupCopy':
    case 'fileCopy': source = t('Source backup'); target = t('Copy destination'); break
    case 'other': target = t('Target'); break
  }
  return [
    {stage:'Source',label:source},
    ...(worker ? [{stage:'Proxy' as const,label:worker}] : []),
    {stage:'Network',label:t('Network')},
    {stage:'Target',label:target},
  ]
}

export function sourceAdvice(path: DeploymentPath, t: Translate) {
  switch (path) {
    case 'vmware':
    case 'hyperv': return t('Source reads limited these runs. Compare datastore latency and simultaneous reads in this window.')
    case 'agent': return t('Check disk read latency and other work on the protected computer during the affected runs.')
    case 'file':
    case 'objectStorage': return t('Check source enumeration, metadata cache latency and the rate of changed-data reads during these runs.')
    case 'entraTenant':
    case 'entraLogs': return t('Check the session for slow tenant requests, throttling or retries during data collection.')
    case 'entraCopy':
    case 'fileCopy':
    case 'backupCopy': return t('Check read throughput at the source backup repository during these copy sessions.')
    case 'other': return t('Open the session and inspect the component VBR identified as the source.')
  }
}
