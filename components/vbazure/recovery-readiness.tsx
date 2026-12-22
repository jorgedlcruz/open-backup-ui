'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
import { useSearchParams } from 'next/navigation'
import { ArrowUpRight, CircleAlert, Clock3, FileCheck2, SearchCheck } from 'lucide-react'
import { Notice } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { policyHref } from '@/lib/vbazure/object-view'
import type { AzureInventory } from '@/lib/vbazure/model'
import { readinessLabels, readinessRows, targetHours, targets, type ReadinessRow } from '@/lib/vbazure/readiness'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { hrefFor, InventoryWarnings, Metric } from './presentation'
import { useAzureInventory } from './use-inventory'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'

const tone={
  ready:ops.success,missing:ops.danger,corrupted:ops.danger,archive:ops.warning,
  stale:ops.warning,unknown:ops.neutral,limited:ops.warning,
}
type Finding=ReadinessRow['finding']
type Formatter=ReturnType<typeof useI18n>['formatNumber']
function age(number:Formatter,ms?:number) {
  if (ms==null) return '—'
  const unit=(value:number,unit:string)=>number(value,{style:'unit',unit,unitDisplay:'short'})
  if (ms<60000) return '<'+unit(1,'minute')
  const min=Math.floor(ms/60000),hours=Math.floor(min/60)
  if (hours>=24) return unit(Math.floor(hours/24),'day')+' '+unit(hours%24,'hour')
  return (hours?unit(hours,'hour')+' ':'')+unit(min%60,'minute')
}

function Assessment({data,hours}:{data:AzureInventory;hours:number}) {
  const {t,formatNumber:number,formatDate}=useI18n()
  const duration=(hours:number)=>number(hours>=24 ? hours/24 : hours,{style:'unit',unit:hours>=24?'day':'hour',unitDisplay:'long'})
  const rows=readinessRows(data,hours)
  const policies=new Map(data.policies.map(p=>[p.id,p.name]))
  const policyName=(id:string)=>policies.get(id) || t('Unknown policy')
  const count=(...states:Finding[])=>number(rows.filter(row=>states.includes(row.finding)).length)
  const link=(...states:Finding[])=>{
    const params=new URLSearchParams({hours:String(hours)})
    for (const state of states) params.append('finding',state)
    return '/vbazure/recovery-readiness?'+params
  }
  const target=<label className={ui.selector}>{t('Recovery age threshold')}
    <select value={hours} onChange={event=>updateQuery({hours:event.target.value})}>
      {targets.map(value=><option key={value} value={value}>{duration(value)}</option>)}
    </select>
  </label>
  return <>
    <InventoryWarnings data={data}/>
    <div className={ops.metrics}>
      <Metric title={t('Within target')} value={count('ready')} tone="success" icon={FileCheck2} href={link('ready')}
        note={t('Direct restore within {time}',{time:duration(hours)})}/>
      <Metric title={t('Past target')} value={count('stale')} tone="warning" icon={Clock3} href={link('stale')}
        note={t('Older than {time}',{time:duration(hours)})}/>
      <Metric title={t('No usable point')} value={count('missing','corrupted')} tone={rows.some(r=>r.finding==='missing'||r.finding==='corrupted')?'failed':undefined}
        icon={CircleAlert} href={link('missing','corrupted')} note={t('Missing {missing} · Corrupted only {corrupted}',{missing:count('missing'),corrupted:count('corrupted')})}/>
      <Metric title={t('Needs review')} value={count('archive','limited','unknown')} icon={SearchCheck} href={link('archive','limited','unknown')}
        note={t('Archive {archive} · Limited {limited} · Unknown {unknown}',{archive:count('archive'),limited:count('limited'),unknown:count('unknown')})}/>
    </div>
    <InventoryTable<ReadinessRow> key={hours} name="recovery-readiness" title={t('Recovery by object')} rows={rows}
      subtitle={t('No test restore is run.')}
      placeholder={t('Search protected objects')} actions={target}
      search={({item,finding,reason})=>[item.name,item.parentName || '',item.resourceId,item.type,item.region,item.subscription,
        item.resourceGroup,t(item.type),readinessLabels[finding],t(readinessLabels[finding]),reason,t(reason),...item.policyIds.map(policyName)]}
      fields={[
        {key:'finding',label:t('Readiness'),values:row=>[row.finding],display:id=>t(readinessLabels[id as Finding] || id)},
        {key:'type',label:t('Object type'),values:row=>[row.item.type],display:id=>t(id)},
        {key:'protection',label:t('Protection type'),values:row=>row.item.protection,display:id=>t(id)},
        {key:'policy',label:t('Job or policy'),values:row=>row.item.policyIds,display:policyName},
        {key:'integrity',label:t('Corruption'),values:row=>row.item.retained?.corrupted ? ['Corrupted points present'] : [],display:id=>t(id)},
        {key:'region',label:t('Region'),values:row=>[row.item.region]},
        {key:'subscription',label:t('Subscription'),values:row=>[row.item.subscription]},
        {key:'group',label:t('Resource group'),values:row=>[row.item.resourceGroup]},
      ]}
      columns={[
        {id:'object',label:t('Object name'),value:r=>r.item.name,render:({item})=><>
          <Link className={ui.titleLink} href={hrefFor('objects',{object:item.id})} prefetch={false}>{item.name}</Link>
          <span className={ui.secondary}>{[t(item.type),item.parentName].filter(Boolean).join(' · ')}</span>
        </>},
        {id:'result',label:t('Readiness'),value:r=>t(readinessLabels[r.finding]),render:({finding,reason})=><>
          <span className={ops.badge+' '+tone[finding]}><i className={ops.dot}/>{t(readinessLabels[finding])}</span>
          <span className={ui.secondary}>{t(reason)}</span>
        </>},
        {id:'age',label:t('Age (hours)'),kind:'number',value:r=>r.ageMs==null?undefined:Number((r.ageMs/3600000).toFixed(3)),
          render:({ageMs,finding})=><span title={age(number,ageMs)} className={tone[finding]+' whitespace-nowrap'}>
            {ageMs==null?'—':ageMs<360000?'<'+number(0.1):number(ageMs/3600000,{maximumFractionDigits:1})}
          </span>},
        {id:'point',label:t('Point (UTC)'),kind:'date',value:r=>r.point?.at,render:({id,point})=>point ? <>
          <Link className={ui.headerLink} href={hrefFor('objects',{object:id,point:point.id})} prefetch={false}>
            <time dateTime={point.at}>{formatDate(point.at,{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'})}</time><ArrowUpRight size={13}/>
          </Link>
          <span className={ui.secondary}>{[t(point.kind),point.pointType && t(point.pointType)].filter(Boolean).join(' · ')}</span>
        </> : <Link className={ui.headerLink} href={hrefFor('objects',{object:id})} prefetch={false}>{t('View full history')}</Link>},
        {id:'region',label:t('Region'),value:r=>r.item.region,render:({item})=><>{item.region || '—'}
          <span className={ui.secondary}>{item.resourceGroup || item.subscription}</span></>},
        {id:'corrupted',label:t('Corrupted'),kind:'number',value:r=>r.item.retained?.corrupted,render:({item})=>
          item.retained?.corrupted ? <Link className={ops.danger} href={hrefFor('objects',{object:item.id,status:'Corrupted'})}
            prefetch={false}>{number(item.retained.corrupted)}{item.pointsComplete?'':'+'}</Link> : item.pointsComplete && item.retained ? '0':'—'},
        {id:'policy',label:t('Jobs & policies'),value:r=>r.item.policyIds.map(policyName).join(', '),render:({item})=>
          item.policyIds.length ? item.policyIds.map(id=><Link key={id} className={ui.headerLink}
            href={policyHref(item.id,id)} prefetch={false}>{policyName(id)}</Link>) : '—'},
      ]}/>
  </>
}

export function RecoveryReadiness() {
  const {t}=useI18n()
  const hours=targetHours(useSearchParams().get('hours'))
  const {data,asOf,sourceName,loading,error,refresh}=useAzureInventory()
  return <div className={ops.console}>
    <AzureHeader view="readiness" asOf={asOf} sourceName={sourceName} refreshing={loading} onRefresh={refresh}/>
    {error ? <Notice error>{error}</Notice> : data ? <Assessment data={data} hours={hours}/> :
      <DataLoading status={t('Loading restore points…')}/>}
  </div>
}
