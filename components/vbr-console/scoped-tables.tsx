'use client'
// Open Backup UI v1.5.0
import {useState} from 'react'
import {RefreshCw} from 'lucide-react'
import {usePathname} from 'next/navigation'
import {Button} from '@/components/ui/button'
import {useI18n} from '@/components/providers/i18n-provider'
import {Empty,Loading,Pager,Panel,SearchBox,Status} from '@/components/investigation/shared'
import {FilterWorkspace} from '@/components/operations/filter-workspace'
import {FilterSelect} from '@/components/operations/filter-facet'
import {pulseSectionForCategory,vbrLabels} from '@/lib/overview/pulse-filters'
import {usePulseQuery} from '@/components/overview/pulse-query'
import {useVmRecoveryOffers} from '@/components/recovery-center/scoped-recovery'
import {outcomeLabels} from '@/lib/overview/directory'
import type {HistoryRow} from '@/lib/overview/history'
import type {ScopedWorkload} from '@/lib/vbr-console/dashboard'
import {viewerResources,type ViewerPage,type ViewerResource,pageSize} from '@/lib/vbr-viewer/model'
import {useConsoleRead} from './use-console-read'
import ops from '@/components/operations/operations.module.css'

export function HistoryTable({rows,day,outcome,record}:{rows:HistoryRow[];day:string|null;outcome:string|null;record:string|null}){
  const {t,formatDate}=useI18n(), [term,setTerm]=useState(''),[page,setPage]=useState(0)
  const matched=rows.filter(r=>(!record||r.id===record)&&(!day || r.startedAt.slice(0,10)===day)&&(!outcome||r.outcome===outcome)&&r.name.toLowerCase().includes(term.trim().toLowerCase()))
  const current=Math.min(page,Math.max(0,Math.ceil(matched.length/pageSize)-1))
  return <><SearchBox value={term} onChange={v=>{setTerm(v);setPage(0)}} label="Search records"/>
    {matched.length?<div className={ops.tableScroll}><table className={ops.table}><thead><tr><th>{t('Name')}</th><th>{t('Started')}</th><th>{t('Type')}</th><th>{t('Result')}</th></tr></thead>
    <tbody>{matched.slice(current*pageSize,(current+1)*pageSize).map(r=><tr key={r.id}><td>{r.name}</td><td>{formatDate(r.startedAt,{dateStyle:'medium',timeStyle:'short'})}</td><td>{r.recordType || '—'}</td><td><Status value={outcomeLabels[r.outcome]}/></td></tr>)}</tbody></table></div>:<Empty>{t('No matching records')}</Empty>}
    <Pager page={current} count={matched.length} size={pageSize} onChange={setPage} label="Sessions"/></>
}
export function ScopedWorkloads({savedSource=false}:{savedSource?:boolean}={}) {
  const {t,formatNumber}=useI18n(),{query,update}=usePulseQuery(),pathname=usePathname()
  const {data,error,loading,refresh}=useConsoleRead<{rows:ScopedWorkload[];complete:boolean}>('/api/console/dashboard?view=workloads',!savedSource)
  const category=query.get('category') || query.get('workload') || '',section=query.get('source'),search=query.get('q') || ''
  const [page,setPage]=useState(0)
  const protectedOnly=query.get('coverage')==='protected', subtype=query.get('subtype')
  const inventory=data?.rows || []
  const visible=protectedOnly ? [...new Map(inventory.filter(r=>(r.points??0)>0).map(r=>[r.id,r])).values()] : inventory
  const kind=(r:ScopedWorkload)=>protectedOnly ? r.protectedCategory || r.category : r.category
  const matched=visible.filter(r=>(!category || kind(r)===category)&&(!subtype || r.subtype===subtype)&&
    (!section || section==='vbr' || section===pulseSectionForCategory('vbr',kind(r)))&&
    [r.name,r.type,r.platform].some(s=>s.toLowerCase().includes(search.toLowerCase().trim())))
  const current=Math.min(page,Math.max(0,Math.ceil(matched.length/pageSize)-1)), shown=matched.slice(current*pageSize,(current+1)*pageSize)
  const offers=useVmRecoveryOffers(shown)
  return <main className={ops.console}><header className={ops.header}><h1>{t(pathname==='/overview/workloads'?'Workloads':'Protected Data')}</h1><Button variant="outline" size="sm" disabled={loading} onClick={refresh}><RefreshCw/>{t('Refresh')}</Button></header>
    <Panel title="Workload inventory" action={data && <span className={ops.smallTag}>{t('{count} matching',{count:formatNumber(matched.length)})}</span>}>
      <FilterWorkspace label="Filters" activeCount={Number(!!category)+Number(!!section)+Number(!!search)+Number(query.has('coverage'))+Number(!!subtype)} onClear={()=>{update({category:null,workload:null,source:null,q:null,coverage:null,subtype:null});setPage(0)}}
        search={<SearchBox label="Search records" value={search} onChange={v=>{update({q:v||null});setPage(0)}}/>}
        filters={<FilterSelect label="Workload type" value={category} onValueChange={v=>{update({category:v||null,workload:null,subtype:null});setPage(0)}}>
          <option value="">{t('All')}</option>{[...new Set((data?.rows || []).map(r=>r.category))].sort().map(id=><option key={id} value={id}>{t(vbrLabels[id] || id)}</option>)}</FilterSelect>}>
      {error?<p role="alert">{t(error)}</p>:loading?<Loading/>:!shown.length?<Empty>{t('No matching records')}</Empty>:
      <div className={ops.tableScroll}><table className={ops.table}><thead><tr><th>{t('Workload name')}</th><th>{t('Type')}</th><th>{t('Platform')}</th><th>{t('Restore points')}</th>{offers.size>0&&<th>{t('Actions')}</th>}</tr></thead>
        <tbody>{shown.map(r=><tr key={r.id+'|'+r.backupId}><td>{r.name}</td><td>{t(r.type)}</td><td>{t(r.platform) || '—'}</td><td>{r.points===null?'—':formatNumber(r.points)}</td>
        {offers.size>0&&<td>{offers.has(r.id+'|'+r.backupId)&&<a className="text-primary underline" href={'/vbr/recovery-center?'+new URLSearchParams({objectId:r.id,backupId:r.backupId})}>{t('Restore')}</a>}</td>}</tr>)}</tbody></table></div>}
      {data&&!data.complete&&<p>{t('Counts include the records returned so far.')}</p>}
      <Pager page={current} count={matched.length} size={pageSize} onChange={setPage} label="Workloads"/>
      </FilterWorkspace></Panel></main>
}

export function ScopedRecords({resource}:{resource:ViewerResource}){
  const {t,formatDate}=useI18n(),[page,setPage]=useState(0)
  const {data,error,loading,refresh}=useConsoleRead<ViewerPage>('/api/console/records?'+new URLSearchParams({resource,offset:String(page*pageSize)}))
  const title=viewerResources[resource].label
  return <main className={ops.console}><header className={ops.header}><h1>{t(title)}</h1><Button size="sm" variant="outline" disabled={loading} onClick={refresh}><RefreshCw/>{t('Refresh')}</Button></header>
    <Panel title={title}>{error?<p role="alert">{t(error)}</p>:loading?<Loading/>:data && <>
      {data.rows.length?<div className={ops.tableScroll}><table className={ops.table}><thead><tr><th>{t('Name')}</th><th>{t('Type')}</th><th>{t('Status')}</th><th>{t('Time')}</th></tr></thead>
      <tbody>{data.rows.map(r=><tr key={r.id}><td>{r.name}</td><td>{t(r.type)}</td><td>{r.status?<Status value={r.status}/>:'—'}</td><td>{r.date?formatDate(r.date,{dateStyle:'medium',timeStyle:'short'}):'—'}</td></tr>)}</tbody></table></div>:<Empty>{t('No matching records')}</Empty>}
      <Pager page={page} count={data.total} size={pageSize} onChange={setPage} label={title}/></>}</Panel></main>
}
