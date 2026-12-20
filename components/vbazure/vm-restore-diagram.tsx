'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { CalendarClock, Cloud, Cpu, DatabaseBackup, Folder, Globe, HardDrive, MapPin, Network, Power } from 'lucide-react'
import { RecoveryConnector, RecoveryDiagram, RecoveryNode, type RecoveryFact, type RecoveryPhase } from '@/components/activity/recovery-diagram'
import type { AzureStatus } from '@/lib/vbazure/model'
import type { RestoreContext, VmPlacement, VmReading, VmRecoveryDetails } from '@/lib/vbazure/recovery'
import type { AzureRestoreDraft, AzureRestoreOptions } from '@/lib/vbazure/restore-spec'
import { bytes } from './presentation'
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

function value(current?:string,previous?:string) {
  if (!current) return <span className={styles.absent}>Not reported</span>
  return <bdi className={previous && previous!==current ? styles.change : undefined}>{current}</bdi>
}

function checked(reading:VmReading<unknown>) {
  return reading.via+' · '+reading.at.slice(0,10)+' '+reading.at.slice(11,16)+' UTC'
}

function ObservedPower({vm}:{vm:VmPlacement}) {
  const power=vm.runtime?.powerState
  return <div className={styles.power}>
    <span data-on={power?.value==='Running'}><Power size={13} aria-hidden/>{power?.value || 'Power state unavailable'}</span>
    {power && <time dateTime={power.at}>{checked(power)}</time>}
  </div>
}

function addresses(reading?:VmReading<string[]>,previous?:VmReading<string[]>) {
  if (!reading) return value()
  return <span className={styles.address} title={checked(reading)}>
    {reading.value.length ? reading.value.map(ip=><bdi key={ip}
      className={previous && !previous.value.includes(ip) ? styles.change : undefined}>{ip}</bdi>) : 'None assigned'}
  </span>
}

function facts(vm:VmPlacement,showIps:boolean,source?:VmPlacement):RecoveryFact[] {
  const list:RecoveryFact[]=[
    {icon:MapPin,label:'Region',value:value(vm.region,source?.region)},
    {icon:Cpu,label:'VM size',value:value(vm.size,source?.size)},
    {icon:Folder,label:'Resource group',value:value(vm.resourceGroup,source?.resourceGroup)},
  ]
  if (showIps) list.push(
    {icon:Globe,label:'Public IP',value:addresses(vm.runtime?.publicIps,source?.runtime?.publicIps)},
    {icon:Network,label:'Private IP',value:addresses(vm.runtime?.privateIps,source?.runtime?.privateIps)},
  )
  return list
}

type Props={details:VmRecoveryDetails;status?:AzureStatus;compact?:boolean;appliance?:string;tier?:string}

export function VmRestoreDiagram({details,status,compact=false,appliance,tier}:Props) {
  const {source,target,mode,pointTime,pointKind,pointSizeBytes,diskCount,startVmAfterRestore}=details
  const phase=status && phases[status]
  const fields=extraFields.filter(([,key])=>source[key] || target[key])
  const targetLabel=mode==='original'?'Original VM':mode==='new'?'New VM':'Target VM'
  const footer=<div className={styles.summary}>
    {appliance && <span><Cloud/>{appliance}</span>}
    {compact && source.subscription && <span>Source subscription · {source.subscription}</span>}
    {pointTime && <span><CalendarClock/><time dateTime={pointTime}>{pointTime.replace('T',' ').replace(/(\.\d+)?Z$/,' UTC')}</time></span>}
    {(pointKind || pointSizeBytes!=null) && <span><DatabaseBackup/>{pointKind || 'Restore point'}{tier && ' · '+tier}{pointSizeBytes!=null && ' · '+bytes(pointSizeBytes)}</span>}
    {diskCount!=null && <span><HardDrive/>{diskCount} {diskCount===1?'disk':'disks'}{details.diskSizeInGb!=null && ' · '+details.diskSizeInGb+' GiB'}</span>}
    {startVmAfterRestore!=null && <span><Power/>{status && 'Requested · '}{startVmAfterRestore?'Power on after restore':'Leave powered off'}</span>}
  </div>
  return <div className={styles.diagram} data-compact={compact}>
    <RecoveryDiagram label="Azure VM restore" nodes={2} footer={footer}>
      <RecoveryNode kind="machine" label="Source VM" name={source.name || 'Not reported'}
        status={status && <ObservedPower vm={source}/>} facts={facts(source,!!status || !!source.runtime)}/>
      <RecoveryConnector label="Restore" phase={phase}/>
      <RecoveryNode kind="destination" label={targetLabel} name={target.name || 'Not reported'}
        status={status && <ObservedPower vm={target}/>} facts={facts(target,!!status,source)} phase={phase}/>
    </RecoveryDiagram>
    {status && <details className={styles.evidence}>
      <summary>How current are these readings?</summary>
      <p>Power shows the last Azure check. Portal readings stay at the time shown. Refresh checks Veeam inventory and, when configured, Azure Resource Manager. Hover over an IP to see its source and timestamp.</p>
      {target.runtime?.powerState?.via!=='Azure' && <p>For automatic power and network checks, configure <Link className="underline" href="/settings/data-sources/azure">Azure access</Link> in Data Sources.</p>}
    </details>}
    {!compact && fields.length>0 && <table className={styles.details} aria-label="Azure placement details">
      <thead><tr><th scope="col">Placement</th><th scope="col">Source VM</th><th scope="col">{targetLabel}</th></tr></thead>
      <tbody>{fields.map(([label,key])=><tr key={key}>
        <th scope="row">{label}</th><td>{value(source[key])}</td><td>{value(target[key],source[key])}</td>
      </tr>)}</tbody>
    </table>}
  </div>
}
