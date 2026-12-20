'use client'
// Open Backup UI v1.6.0
import { useI18n } from '@/components/providers/i18n-provider'
import Link from 'next/link'
import { CalendarClock, Cloud, Cpu, DatabaseBackup, Folder, Globe, HardDrive, MapPin, Network, Power } from 'lucide-react'
import { RecoveryConnector, RecoveryDiagram, RecoveryNode, type RecoveryFact, type RecoveryPhase } from '@/components/activity/recovery-diagram'
import type { AzureStatus } from '@/lib/vbazure/model'
import type { RestoreContext, VmPlacement, VmReading, VmRecoveryDetails } from '@/lib/vbazure/recovery'
import type { AzureRestoreDraft, AzureRestoreOptions } from '@/lib/vbazure/restore-spec'
import { useAzureFormats } from './presentation'
import styles from './vm-restore-diagram.module.css'

// Preview only. Review and session details come from the resolved appliance request.
export function vmPreview({object,point}:RestoreContext,options:AzureRestoreOptions,draft:AzureRestoreDraft):VmRecoveryDetails {
  const vm=options.snapshot
  const source={
    runtime:object.runtime,
    name:vm?.name || object.name, region:vm?.region?.name || point.region || object.region,
    size:vm?.size, resourceGroup:vm?.resourceGroup?.name || object.resourceGroup,
    subscription:vm?.subscription?.name || object.subscription,
  }
  const original=draft.mode==='original'
  const sameSubscription=!draft.subscriptionId || draft.subscriptionId===vm?.subscription?.id
  const region=draft.regionId || vm?.region?.id
  const group=draft.resourceGroupId || (sameSubscription ? vm?.resourceGroup?.id : undefined)
  const size=draft.vmSizeName || vm?.size
  const target=original ? {name:object.name,region:object.region,resourceGroup:object.resourceGroup} : {
    name:draft.name?.trim(),
    region:options.regions ? options.regions.find(r=>r.id===region)?.name : region===vm?.region?.id ? vm?.region?.name : undefined,
    size:size && (!options.sizes || options.sizes.includes(size)) ? size : undefined,
    resourceGroup:options.resourceGroups ? options.resourceGroups.find(r=>r.id===group)?.name :
      group===vm?.resourceGroup?.id ? vm?.resourceGroup?.name : undefined,
  }
  return {source,target,mode:original?'original':'new',pointTime:point.at,pointKind:point.kind,
    pointSizeBytes:point.sizeBytes,startVmAfterRestore:draft.startVmAfterRestore,diskCount:options.disks?.length || undefined,
    diskSizeInGb:vm?.diskSizeInGb}
}

const phases:Record<AzureStatus,RecoveryPhase>={success:'completed',running:'active',warning:'warning',failed:'failed',other:'unknown'}
const extraFields = [
  ['Subscription','subscription'],['Availability zone','zone'],['Virtual network','network'],
  ['Subnet','subnet'],['Network security group','securityGroup'],
] as const

type Translate = ReturnType<typeof useI18n>['t']
function value(t:Translate,current?:string,previous?:string) {
  if (!current) return <span className={styles.absent}>{t('Not reported')}</span>
  return <bdi className={previous && previous!==current ? styles.change : undefined}>{current}</bdi>
}

function checked(reading:VmReading<unknown>) {
  return reading.via+' · '+reading.at.slice(0,10)+' '+reading.at.slice(11,16)+' UTC'
}

function ObservedPower({vm}:{vm:VmPlacement}) {
  const { t } = useI18n()
  const power=vm.runtime?.powerState
  return <div className={styles.power}>
    <span data-on={power?.value==='Running'}><Power size={13} aria-hidden/>{t(power?.value || 'Power state unavailable')}</span>
    {power && <time dateTime={power.at}>{checked(power)}</time>}
  </div>
}

function addresses(t:Translate,reading?:VmReading<string[]>,previous?:VmReading<string[]>) {
  if (!reading) return value(t)
  return <span className={styles.address} title={checked(reading)}>
    {reading.value.length ? reading.value.map(ip=><bdi key={ip}
      className={previous && !previous.value.includes(ip) ? styles.change : undefined}>{ip}</bdi>) : t('None assigned')}
  </span>
}

function facts(t:Translate,vm:VmPlacement,showIps:boolean,source?:VmPlacement):RecoveryFact[] {
  const list:RecoveryFact[]=[
    {icon:MapPin,label:t('Region'),value:value(t,vm.region,source?.region)},
    {icon:Cpu,label:t('VM size'),value:value(t,vm.size,source?.size)},
    {icon:Folder,label:t('Resource group'),value:value(t,vm.resourceGroup,source?.resourceGroup)},
  ]
  if (showIps) list.push(
    {icon:Globe,label:t('Public IP'),value:addresses(t,vm.runtime?.publicIps,source?.runtime?.publicIps)},
    {icon:Network,label:t('Private IP'),value:addresses(t,vm.runtime?.privateIps,source?.runtime?.privateIps)},
  )
  return list
}

type Props={details:VmRecoveryDetails;status?:AzureStatus;compact?:boolean;appliance?:string;tier?:string}

export function VmRestoreDiagram({details,status,compact=false,appliance,tier}:Props) {
  const { bytes } = useAzureFormats()
  const { t, formatNumber } = useI18n()
  const {source,target,mode,pointTime,pointKind,pointSizeBytes,diskCount,startVmAfterRestore}=details
  const phase=status && phases[status]
  const fields=extraFields.filter(([,key])=>source[key] || target[key])
  const targetLabel=mode==='original'?t('Original VM'):mode==='new'?t('New VM'):t('Target VM')
  const footer=<div className={styles.summary}>
    {appliance && <span><Cloud/>{appliance}</span>}
    {compact && source.subscription && <span>{t('Source subscription')} · {source.subscription}</span>}
    {pointTime && <span><CalendarClock/><time dateTime={pointTime}>{pointTime.replace('T',' ').replace(/(\.\d+)?Z$/,' UTC')}</time></span>}
    {(pointKind || pointSizeBytes!=null) && <span><DatabaseBackup/>{t(pointKind || 'Restore point')}{tier && ' · '+t(tier)}{pointSizeBytes!=null && ' · '+bytes(pointSizeBytes)}</span>}
    {diskCount!=null && <span><HardDrive/>{t('Disks')} · {formatNumber(diskCount)}{details.diskSizeInGb!=null && ' · '+formatNumber(details.diskSizeInGb)+' GiB'}</span>}
    {startVmAfterRestore!=null && <span><Power/>{status && t('Requested')+' · '}{startVmAfterRestore?t('Power on after restore'):t('Leave powered off')}</span>}
  </div>
  return <div className={styles.diagram} data-compact={compact}>
    <RecoveryDiagram label={t('Azure VM restore')} nodes={2} footer={footer}>
      <RecoveryNode kind="machine" label={t('Source VM')} name={source.name || t('Not reported')}
        status={status && <ObservedPower vm={source}/>} facts={facts(t,source,!!status || !!source.runtime)}/>
      <RecoveryConnector label={t('Restore')} phase={phase}/>
      <RecoveryNode kind="destination" label={targetLabel} name={target.name || t('Not reported')}
        status={status && <ObservedPower vm={target}/>} facts={facts(t,target,!!status,source)} phase={phase}/>
    </RecoveryDiagram>
    {status && target.runtime?.powerState?.via!=='Azure' && <div className={styles.evidence}>
      <Link className="underline" href="/settings/data-sources/azure">{t('Azure access')}</Link>
    </div>}
    {!compact && fields.length>0 && <table className={styles.details} aria-label={t('Azure placement details')}>
      <thead><tr><th scope="col">{t('Placement')}</th><th scope="col">{t('Source VM')}</th><th scope="col">{targetLabel}</th></tr></thead>
      <tbody>{fields.map(([label,key])=><tr key={key}>
        <th scope="row">{t(label)}</th><td>{value(t,source[key])}</td><td>{value(t,target[key],source[key])}</td>
      </tr>)}</tbody>
    </table>}
  </div>
}
