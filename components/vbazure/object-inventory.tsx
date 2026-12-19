'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { Archive, ArrowUpRight, Camera, DatabaseBackup, ShieldCheck } from 'lucide-react'
import type { AzureInventory, AzureObject, AzureProtection } from '@/lib/vbazure/model'
import { actionLabel, policyHref, restoreHref } from '@/lib/vbazure/object-view'
import { InventoryTable } from './inventory-table'
import { bytes, hrefFor, Metric, number, Protection, stamp } from './presentation'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './object.module.css'

function objectHref(object:AzureObject) {
  return '/vbazure/objects/' + encodeURIComponent(object.id)
}
function pointCount(object:AzureObject, kind?:AzureProtection) {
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
  const point = item.retained?.latest
  if (!point) return <Link className={ui.headerLink} href={objectHref(item)}>Inspect</Link>
  const action = actionLabel(point)
  const supported = action === 'Restore' || action === 'Retrieve'
  const label = supported ? action : 'Details'
  return <Link className={styles.restore} prefetch={false} aria-label={label + ' · ' + item.name + ' · ' + point.at}
    title={label + ' · ' + point.kind + ' · ' + point.at}
    href={supported ? restoreHref(item.id,point.id) : objectHref(item) + '?point=' + encodeURIComponent(point.id)}>
    {label}<ArrowUpRight size={13}/>
  </Link>
}

export function Objects({data}:{data:AzureInventory}) {
  const names = new Map(data.policies.map(p=>[p.id,p.name]))
  const policyName = (id:string) => names.get(id) ?? 'Unknown policy'
  const rows = data.objects
  const partial = rows.some(item=>!item.pointsComplete || !item.retained)
  const total = (kind?:AzureProtection) => {
    const value = rows.reduce((sum,item)=>sum+((kind ? item.retained?.byKind[kind] : item.retained?.count) ?? 0),0)
    return partial ? value ? number(value) + '+ points reported' : 'Partial point history' : number(value) + (value === 1 ? ' retained point' : ' retained points')
  }
  return <>
    <div className={ops.metrics}>
      <Metric title="Protected objects" icon={ShieldCheck} value={rows.length} note={total()} href="/vbazure/objects"/>
      {(['Snapshot','Backup','Archive'] as const).map((kind,i)=>
        <Metric key={kind} title={['Snapshots','Backups','Archives'][i]} icon={[Camera,DatabaseBackup,Archive][i]}
          value={rows.filter(item=>item.protection.includes(kind)).length} note={total(kind)}
          href={hrefFor('objects',{protection:kind})}/>)}
    </div>
    <InventoryTable name="objects" title="Protected objects" rows={rows}
      subtitle="Select an object for its full history. Restore opens the latest retained point. A + marks a partial count."
      placeholder="Search objects, policies, regions, resource groups or VM sizes"
      search={item=>[item.name,item.type,item.region,item.resourceGroup,item.subscription,item.resourceId,
        item.osType ?? '',item.vmSize ?? '',item.parentName ?? '',...item.protection,...item.policyIds.map(policyName)]}
      fields={[
        {key:'protection',label:'Protection type',values:item=>item.protection},
        {key:'type',label:'Object type',values:item=>[item.type]},
        {key:'policy',label:'Job or policy',values:item=>item.policyIds,display:policyName},
        {key:'region',label:'Region',values:item=>[item.region]},
        {key:'retention',label:'GFS retention',values:item=>item.retained?.gfs.length ? item.retained.gfs : item.retained?.count ? ['No GFS flag'] : []},
        {key:'condition',label:'Point history',values:condition},
        {key:'subscription',label:'Subscription',values:item=>[item.subscription]},
        {key:'group',label:'Resource group',values:item=>[item.resourceGroup]},
        {key:'os',label:'Operating system',values:item=>item.osType ? [item.osType] : []},
      ]}
      columns={[
        {id:'object',label:'Object name',value:item=>item.name,render:item=><>
          <Link className={ui.titleLink} href={objectHref(item)} prefetch={false}>{item.name}</Link>
          <span className={ui.secondary}>{[item.type,item.osType,item.vmSize,item.parentName].filter(Boolean).join(' · ')}</span>
        </>},
        {id:'region',label:'Region',value:item=>item.region,render:item=><>{item.region||'—'}<span className={ui.secondary}>{item.resourceGroup||item.subscription}</span></>},
        {id:'protection',label:'Protection',value:item=>item.protection.join(', '),render:item=>
          item.protection.length ? <div className={styles.types}>{item.protection.map(kind=>
            <Link key={kind} href={objectHref(item)+'?kind='+kind} prefetch={false}>
              <Protection kinds={[kind]}/><strong>{pointCount(item,kind)}</strong>
            </Link>)}</div> : <span className={ops.neutral}>{item.pointsComplete ? 'No points' : 'Unconfirmed'}</span>},
        {id:'points',label:'Points',kind:'number',value:item=>item.retained?.count,render:item=><>
          <Link href={objectHref(item)} className={ui.headerLink} prefetch={false}>{pointCount(item)}</Link>
          {!!item.retained?.corrupted && <span className={ops.danger}>{item.retained.corrupted} corrupted</span>}
        </>},
        {id:'retention',label:'GFS retention',value:item=>item.retained?.gfs.join(' · ') || '—'},
        {id:'policy',label:'Jobs & policies',value:item=>item.policyIds.map(policyName).join(', '),render:item=>item.policyIds.length ?
          item.policyIds.map(id=><Link key={id} className={ui.headerLink} href={policyHref(item.id,id)} prefetch={false}>{policyName(id)}</Link>) : '—'},
        {id:'size',label:'Source size',value:item=>item.sizeBytes,render:item=>bytes(item.sizeBytes)},
        {id:'latest',label:'Latest point (UTC)',kind:'date',value:item=>item.retained?.latest?.at,render:item=>{
          const point=item.retained?.latest
          return point ? <><Link href={objectHref(item)+'?point='+encodeURIComponent(point.id)} className={ui.titleLink} prefetch={false}>
            <time dateTime={point.at}>{stamp(point.at)}</time></Link>
            <span className={ui.secondary}>{[point.kind,point.pointType,point.sizeBytes != null && bytes(point.sizeBytes)].filter(Boolean).join(' · ')}</span></> : '—'
        }},
        {id:'action',label:'Latest action',value:item=>item.retained?.latest ? actionLabel(item.retained.latest) : 'Inspect',
          render:item=><RestoreLatest item={item}/>},
      ]}/>
  </>
}
