'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ArrowUpRight, CircleAlert, Clock3, FileCheck2, SearchCheck } from 'lucide-react'
import { Notice } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { policyHref } from '@/lib/vbazure/object-view'
import type { AzureInventory } from '@/lib/vbazure/model'
import { readinessLabels, readinessRows, targetHours, targets, type ReadinessRow } from '@/lib/vbazure/readiness'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { hrefFor, InventoryWarnings, Metric, number, stamp } from './presentation'
import { useAzureInventory } from './use-inventory'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'

const tone={
  ready:ops.success,missing:ops.danger,corrupted:ops.danger,archive:ops.warning,
  stale:ops.warning,unknown:ops.neutral,limited:ops.warning,
}
type Finding=ReadinessRow['finding']
const duration=(hours:number)=>hours>=24 ? hours/24+(hours===24?' day':' days') : hours+(hours===1?' hour':' hours')

function age(ms?:number) {
  if (ms==null) return '—'
  if (ms<60000) return '<1 min'
  const min=Math.floor(ms/60000),hours=Math.floor(min/60)
  if (hours>=24) return Math.floor(hours/24)+'d '+hours%24+'h'
  return (hours?hours+'h ':'')+min%60+'m'
}

function Assessment({data,hours}:{data:AzureInventory;hours:number}) {
  const rows=readinessRows(data,hours)
  const policies=new Map(data.policies.map(p=>[p.id,p.name]))
  const policyName=(id:string)=>policies.get(id) || 'Unknown policy'
  const count=(...states:Finding[])=>number(rows.filter(row=>states.includes(row.finding)).length)
  const link=(...states:Finding[])=>{
    const params=new URLSearchParams({hours:String(hours)})
    for (const state of states) params.append('finding',state)
    return '/vbazure/recovery-readiness?'+params
  }
  const target=<label className={ui.selector}>Target age
    <select value={hours} onChange={event=>updateQuery({hours:event.target.value})}>
      {targets.map(value=><option key={value} value={value}>{duration(value)}</option>)}
    </select>
  </label>
  return <>
    <InventoryWarnings data={data}/>
    <div className={ops.metrics}>
      <Metric title="Within target" value={count('ready')} tone="success" icon={FileCheck2} href={link('ready')}
        note={'Direct restore within '+duration(hours)}/>
      <Metric title="Past target" value={count('stale')} tone="warning" icon={Clock3} href={link('stale')}
        note={'Newest direct point older than '+duration(hours)}/>
      <Metric title="No usable point" value={count('missing','corrupted')} tone={rows.some(r=>r.finding==='missing'||r.finding==='corrupted')?'failed':undefined}
        icon={CircleAlert} href={link('missing','corrupted')} note={count('missing')+' missing · '+count('corrupted')+' corrupted only'}/>
      <Metric title="Needs review" value={count('archive','limited','unknown')} icon={SearchCheck} href={link('archive','limited','unknown')}
        note={count('archive')+' archive · '+count('limited')+' limited · '+count('unknown')+' unconfirmed'}/>
    </div>
    <InventoryTable<ReadinessRow> key={hours} name="recovery-readiness" title="Recovery by object" rows={rows}
      subtitle="The newest point available for direct restore is checked against your target at the inventory time. This check does not run a test restore."
      placeholder="Search objects, policies, regions or resource groups" actions={target}
      search={({item,finding,reason})=>[item.name,item.parentName || '',item.resourceId,item.type,item.region,item.subscription,
        item.resourceGroup,readinessLabels[finding],reason,...item.policyIds.map(policyName)]}
      fields={[
        {key:'finding',label:'Readiness',values:row=>[row.finding],display:id=>readinessLabels[id as Finding] || id},
        {key:'type',label:'Object type',values:row=>[row.item.type]},
        {key:'protection',label:'Protection type',values:row=>row.item.protection},
        {key:'policy',label:'Job or policy',values:row=>row.item.policyIds,display:policyName},
        {key:'integrity',label:'Corruption',values:row=>row.item.retained?.corrupted ? ['Corrupted points present'] : []},
        {key:'region',label:'Region',values:row=>[row.item.region]},
        {key:'subscription',label:'Subscription',values:row=>[row.item.subscription]},
        {key:'group',label:'Resource group',values:row=>[row.item.resourceGroup]},
      ]}
      columns={[
        {id:'object',label:'Object name',value:r=>r.item.name,render:({item})=><>
          <Link className={ui.titleLink} href={hrefFor('objects',{object:item.id})} prefetch={false}>{item.name}</Link>
          <span className={ui.secondary}>{[item.type,item.parentName].filter(Boolean).join(' · ')}</span>
        </>},
        {id:'result',label:'Readiness',value:r=>readinessLabels[r.finding],render:({finding,reason})=><>
          <span className={ops.badge+' '+tone[finding]}><i className={ops.dot}/>{readinessLabels[finding]}</span>
          <span className={ui.secondary}>{reason}</span>
        </>},
        {id:'age',label:'Age (hours)',kind:'number',value:r=>r.ageMs==null?undefined:Number((r.ageMs/3600000).toFixed(3)),
          render:({ageMs,finding})=><span title={age(ageMs)} className={tone[finding]+' whitespace-nowrap'}>
            {ageMs==null?'—':ageMs<360000?'<0.1':(ageMs/3600000).toLocaleString(undefined,{maximumFractionDigits:1})}
          </span>},
        {id:'point',label:'Point (UTC)',kind:'date',value:r=>r.point?.at,render:({id,point})=>point ? <>
          <Link className={ui.headerLink} href={hrefFor('objects',{object:id,point:point.id})} prefetch={false}>
            <time dateTime={point.at}>{stamp(point.at)}</time><ArrowUpRight size={13}/>
          </Link>
          <span className={ui.secondary}>{[point.kind,point.pointType].filter(Boolean).join(' · ')}</span>
        </> : <Link className={ui.headerLink} href={hrefFor('objects',{object:id})} prefetch={false}>Inspect history</Link>},
        {id:'region',label:'Region',value:r=>r.item.region,render:({item})=><>{item.region || '—'}
          <span className={ui.secondary}>{item.resourceGroup || item.subscription}</span></>},
        {id:'corrupted',label:'Corrupted',kind:'number',value:r=>r.item.retained?.corrupted,render:({item})=>
          item.retained?.corrupted ? <Link className={ops.danger} href={hrefFor('objects',{object:item.id,status:'Corrupted'})}
            prefetch={false}>{number(item.retained.corrupted)}{item.pointsComplete?'':'+'}</Link> : item.pointsComplete && item.retained ? '0':'—'},
        {id:'policy',label:'Jobs & policies',value:r=>r.item.policyIds.map(policyName).join(', '),render:({item})=>
          item.policyIds.length ? item.policyIds.map(id=><Link key={id} className={ui.headerLink}
            href={policyHref(item.id,id)} prefetch={false}>{policyName(id)}</Link>) : '—'},
      ]}/>
  </>
}

export function RecoveryReadiness() {
  const hours=targetHours(useSearchParams().get('hours'))
  const {data,asOf,sourceName,loading,error,refresh}=useAzureInventory()
  return <div className={ops.console}>
    <AzureHeader view="readiness" asOf={asOf} sourceName={sourceName} refreshing={loading} onRefresh={refresh}/>
    {error ? <Notice error>{error}</Notice> : data ? <Assessment data={data} hours={hours}/> :
      <DataLoading status="Checking retained restore points…"/>}
  </div>
}
