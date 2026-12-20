'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
import { Archive, ArrowUpRight, Camera, DatabaseBackup, ShieldCheck } from 'lucide-react'
import type { AzureInventory, AzureObject, AzureProtection } from '@/lib/vbazure/model'
import { actionLabel, policyHref, restoreHref } from '@/lib/vbazure/object-view'
import { InventoryTable } from './inventory-table'
import { hrefFor, Metric, Protection, useAzureFormats } from './presentation'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './object.module.css'

function objectHref(object:AzureObject) {
  return '/vbazure/objects/' + encodeURIComponent(object.id)
}
function pointCount(number:(n:number)=>string, object:AzureObject, kind?:AzureProtection) {
  if (!object.retained) return '—'
  const n = kind ? object.retained.byKind[kind] ?? 0 : object.retained.count
  return object.pointsComplete ? number(n) : n ? number(n)+'+' : '—'
}
function condition(item:AzureObject) {
  const states = []
  if (!item.pointsComplete || !item.retained) states.push('Partial history')
  if (item.retained?.corrupted) states.push('Corrupted points')
  if (item.retained?.count) states.push('Retained points')
  else if (item.pointsComplete && item.retained) states.push('No retained points')
  return states
}
function RestoreLatest({item}:{item:AzureObject}) {
  const { t } = useI18n()
  const point = item.retained?.latest
  if (!point) return <Link className={ui.headerLink} href={objectHref(item)}>{t('Inspect')}</Link>
  const action = actionLabel(point)
  const supported = action === 'Restore' || action === 'Retrieve'
  const label = t(supported ? action : 'Details')
  return <Link className={styles.restore} prefetch={false} aria-label={label + ' · ' + item.name + ' · ' + point.at}
    title={label + ' · ' + t(point.kind) + ' · ' + point.at}
    href={supported ? restoreHref(item.id,point.id) : objectHref(item) + '?point=' + encodeURIComponent(point.id)}>
    {label}<ArrowUpRight size={13}/>
  </Link>
}

export function Objects({data}:{data:AzureInventory}) {
  const { bytes, number, stamp } = useAzureFormats()
  const { t } = useI18n()
  const names = new Map(data.policies.map(p=>[p.id,p.name]))
  const policyName = (id:string) => names.get(id) ?? t('Unknown policy')
  const rows = data.objects
  const partial = rows.some(item=>!item.pointsComplete || !item.retained)
  const total = (kind?:AzureProtection) => {
    const value = rows.reduce((sum,item)=>sum+((kind ? item.retained?.byKind[kind] : item.retained?.count) ?? 0),0)
    if (partial && !value) return t('Partial history')
    return t('Retained restore points')+' · '+number(value)+(partial ? '+' : '')
  }
  return <>
    <div className={ops.metrics}>
      <Metric title={t('Protected objects')} icon={ShieldCheck} value={rows.length} note={total()} href="/vbazure/objects"/>
      {(['Snapshot','Backup','Archive'] as const).map((kind,i)=>
        <Metric key={kind} title={t(['Snapshots','Backups','Archives'][i])} icon={[Camera,DatabaseBackup,Archive][i]}
          value={rows.filter(item=>item.protection.includes(kind)).length} note={total(kind)}
          href={hrefFor('objects',{protection:kind})}/>)}
    </div>
    <InventoryTable name="objects" title={t('Protected objects')} rows={rows}
      placeholder={t('Search protected objects')}
      search={item=>[item.name,item.type,t(item.type),item.region,item.resourceGroup,item.subscription,item.resourceId,
        item.osType ?? '',item.vmSize ?? '',item.parentName ?? '',...item.protection,...item.protection.map(kind=>t(kind)),...item.policyIds.map(policyName)]}
      fields={[
        {key:'protection',label:t('Protection type'),display:t,values:item=>item.protection},
        {key:'type',label:t('Object type'),display:t,values:item=>[item.type]},
        {key:'policy',label:t('Job or policy'),values:item=>item.policyIds,display:policyName},
        {key:'region',label:t('Region'),values:item=>[item.region]},
        {key:'retention',label:t('GFS retention'),display:t,values:item=>item.retained?.gfs.length ? item.retained.gfs : item.retained?.count ? ['No GFS flag'] : []},
        {key:'condition',label:t('Point history'),display:t,values:condition},
        {key:'subscription',label:t('Subscription'),values:item=>[item.subscription]},
        {key:'group',label:t('Resource group'),values:item=>[item.resourceGroup]},
        {key:'os',label:t('Operating system'),values:item=>item.osType ? [item.osType] : []},
      ]}
      columns={[
        {id:'object',label:t('Object name'),value:item=>item.name,render:item=><>
          <Link className={ui.titleLink} href={objectHref(item)} prefetch={false}>{item.name}</Link>
          <span className={ui.secondary}>{[t(item.type),item.osType,item.vmSize,item.parentName].filter(Boolean).join(' · ')}</span>
        </>},
        {id:'region',label:t('Region'),value:item=>item.region,render:item=><>{item.region||'—'}<span className={ui.secondary}>{item.resourceGroup||item.subscription}</span></>},
        {id:'protection',label:t('Protection'),value:item=>item.protection.join(', '),render:item=>
          item.protection.length ? <div className={styles.types}>{item.protection.map(kind=>
            <Link key={kind} href={objectHref(item)+'?kind='+kind} prefetch={false}>
              <Protection kinds={[kind]}/><strong>{pointCount(number,item,kind)}</strong>
            </Link>)}</div> : <span className={ops.neutral}>{item.pointsComplete ? t('No points') : t('Unconfirmed')}</span>},
        {id:'points',label:t('Points'),kind:'number',value:item=>item.retained?.count,render:item=><>
          <Link href={objectHref(item)} className={ui.headerLink} prefetch={false}>{pointCount(number,item)}</Link>
          {!!item.retained?.corrupted && <span className={ops.danger}>{t('Corrupted')} · {item.retained.corrupted}</span>}
        </>},
        {id:'retention',label:t('GFS retention'),value:item=>item.retained?.gfs.map(flag=>t(flag)).join(' · ') || '—'},
        {id:'policy',label:t('Jobs & policies'),value:item=>item.policyIds.map(policyName).join(', '),render:item=>item.policyIds.length ?
          item.policyIds.map(id=><Link key={id} className={ui.headerLink} href={policyHref(item.id,id)} prefetch={false}>{policyName(id)}</Link>) : '—'},
        {id:'size',label:t('Source size'),value:item=>item.sizeBytes,render:item=>bytes(item.sizeBytes)},
        {id:'latest',label:t('Latest point (UTC)'),kind:'date',value:item=>item.retained?.latest?.at,render:item=>{
          const point=item.retained?.latest
          return point ? <><Link href={objectHref(item)+'?point='+encodeURIComponent(point.id)} className={ui.titleLink} prefetch={false}>
            <time dateTime={point.at}>{stamp(point.at)}</time></Link>
            <span className={ui.secondary}>{[t(point.kind),point.pointType && t(point.pointType),point.sizeBytes != null && bytes(point.sizeBytes)].filter(Boolean).join(' · ')}</span></> : '—'
        }},
        {id:'action',label:t('Latest action'),value:item=>item.retained?.latest ? actionLabel(item.retained.latest) : 'Inspect',
          render:item=><RestoreLatest item={item}/>},
      ]}/>
  </>
}
