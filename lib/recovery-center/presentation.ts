// Open Backup UI v1.4.0
import type { Translator } from '../i18n/presentation'
import { investigationLabel } from '../investigation/presentation'

const labels:Record<string,string>={InstantRecovery:'Instant VM Recovery',RestoreVm:'Entire VM restore',FileLevelRestore:'Guest file restore',
  BrowseActiveDirectory:'Microsoft Active Directory',BrowseSql:'Microsoft SQL Server','Waiting for Explorer':'Waiting for Explorer',
  'Checking with VBR':'Checking with VBR','Browse session unconfirmed':'Browse session unconfirmed',
  LinuxFileLevelRestore:'Guest file restore · Linux',ApplicationLevelRestore:'Application item restore',PublishBackupContentViaMount:'Published disks',
  FirstClassDiskInstantRestore:'First Class Disk Recovery',CloudDirectorVmRestore:'Cloud Director VM restore',QuickMigration:'Quick Migration',
  Queued:'Queued',Submitting:'Submitting',Accepted:'Accepted','Not started':'Not started','Outcome unknown':'Outcome unknown',Mounted:'Mounted'}

export function recoveryCenterLabel(t:Translator, raw?:string|null) {
  return raw && Object.hasOwn(labels,raw) ? t(labels[raw]) : investigationLabel(t,raw).replace(/([a-z])([A-Z])/g,'$1 $2')
}
