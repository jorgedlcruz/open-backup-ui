'use client'
// Open Backup UI v1.6.0
import { useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, List, LockKeyhole, X } from 'lucide-react'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { FilterFields } from '@/components/operations/filter-fields'
import { FilterFacet } from '@/components/operations/filter-facet'
import { Empty, Pager, Panel, SearchBox } from '@/components/investigation/shared'
import { Button } from '@/components/ui/button'
import { SortableGrid } from '@/components/ui/sortable-grid'
import { Export } from '@/components/vbm-jobs/shared'
import { cn } from '@/lib/utils'
import type { AzureObjectDetail, AzureRestorePoint } from '@/lib/vbazure/object-points'
import { actionLabel, pointExport, pointList, pointStatus, policyHref, restoreHref } from '@/lib/vbazure/object-view'
import { updateQuery } from './inventory-table'
import { bytes, number, Protection } from './presentation'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './object.module.css'

function Calendar({rows,select}:{rows:AzureRestorePoint[];select:(day:string)=>void}) {
  const [selected,setSelected]=useState('')
  const months=[...new Set(rows.map(p=>p.at.slice(0,7)))]
  const index=Math.max(0,months.indexOf(selected))
  const month=months[index]
  const start=new Date(month+'-01T00:00Z')
  const length=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate()
  const counts=new Map<string, {retained:number;corrupt:number}>()
  for (const p of rows) {
    const day=p.at.slice(0,10)
    const totals=counts.get(day) || {retained:0,corrupt:0}
    if (p.corrupted) totals.corrupt++
    else totals.retained++
    counts.set(day,totals)
  }
  return <div className={styles.calendar}>
    <div className={ui.tags}>
      <Button variant="ghost" size="icon" aria-label="Earlier month" disabled={index===months.length-1} onClick={()=>setSelected(months[index+1])}><ChevronLeft size={15}/></Button>
      <select aria-label="Month (UTC)" value={month} onChange={e=>setSelected(e.target.value)}>
        {months.map(m=><option key={m} value={m}>{new Date(m+'-01T00:00Z').toLocaleString(undefined,{month:'long',year:'numeric',timeZone:'UTC'})}</option>)}
      </select>
      <Button variant="ghost" size="icon" aria-label="Later month" disabled={!index} onClick={()=>setSelected(months[index-1])}><ChevronRight size={15}/></Button>
      <span className={ui.secondary}>Select a day to see its restore points in UTC.</span>
    </div>
    <div className={styles.days}>
      {['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(day=><span key={day}>{day}</span>)}
      {Array.from({length},(_,i)=>{
        const day=month+'-'+String(i+1).padStart(2,'0'), totals=counts.get(day)
        const label=day+' · '+(totals?.retained || 0)+' retained · '+(totals?.corrupt || 0)+' corrupted'
        return <button key={day} type="button" disabled={!totals} title={label} aria-label={label}
          style={i===0 ? {gridColumnStart:(start.getUTCDay()+6)%7+1} : undefined} onClick={()=>select(day)}>
          {i+1}
          {totals && <span><strong>{number(totals.retained)}</strong>{totals.corrupt>0 && <b>{totals.corrupt} ×</b>}</span>}
        </button>
      })}
    </div>
  </div>
}

export function PointHistory({detail}:{detail:AzureObjectDetail}) {
  const params=useSearchParams()
  const {rows,names,facets,active}=pointList(detail,params)
  const date=params.get('date'), calendar=params.get('view')==='calendar'
  const [page,setPage]=useState(0)
  const pageSize=25, current=Math.min(page,Math.max(0,Math.ceil(rows.length/pageSize)-1))
  function update(changes:Record<string,string|string[]|null>, replace=false) {
    setPage(0)
    updateQuery(changes,replace)
  }
  const reset = ()=>update(Object.fromEntries(['date','q',...facets.map(field=>field.key)].map(key=>[key,null])))
  const label=(p:AzureRestorePoint)=>names.get(p.policyId || '') || ''
  const columns = [
    {id:'at',value:(p:AzureRestorePoint)=>p.at,kind:'date'} as const,
    {id:'kind',value:(p:AzureRestorePoint)=>p.kind},
    {id:'type',value:(p:AzureRestorePoint)=>p.pointType},
    {id:'size',value:(p:AzureRestorePoint)=>p.sizeBytes},
    {id:'gfs',value:(p:AzureRestorePoint)=>p.gfs.join(', ')},
    {id:'tier',value:(p:AzureRestorePoint)=>p.tier},
    {id:'policy',value:label},
    {id:'status',value:pointStatus},
    null,
  ]
  return <Panel title="Recovery point explorer" action={
    <div className={styles.views}>
      <button type="button" aria-pressed={!calendar} onClick={()=>update({view:null})}><List size={14}/>List</button>
      <button type="button" aria-pressed={calendar} onClick={()=>update({view:'calendar',date:null})}><CalendarDays size={14}/>Calendar</button>
    </div>
  }>
    <FilterWorkspace label="Grid filters" activeCount={active} onClear={reset}
      search={<SearchBox label="Search recovery points" value={params.get('q') || ''} onChange={q=>update({q:q.slice(0,200)},true)}/>}
      actions={<Export rows={pointExport(detail,rows)} name={'azure-points-' + detail.object.name.replace(/[^\w.-]/g,'_')}/>}
      filters={<FilterFields>{facets.map((field,i)=><FilterFacet key={field.key} defaultOpen={i<2}
        title={field.title} selected={field.selected} options={field.options} onChange={values=>update({[field.key]:values})}/>)}</FilterFields>}>
      <div className={styles.counts}>
        <span>{number(rows.length)} of {number(detail.points.length)} points · {detail.object.pointsComplete ? 'All retained history' : 'Partial history'} · UTC</span>
        {date && <button type="button" onClick={()=>update({date:null})}>{date}<X size={13}/></button>}
      </div>
      {!rows.length ? <Empty>{active ? 'No points match these filters.' : detail.object.pointsComplete ?
        'No restore points reported for this object.' : 'Restore point history is incomplete.'}</Empty>
        : calendar ? <Calendar rows={rows} select={day=>update({view:null,date:day})}/> :
        <>
          <SortableGrid columns={columns} rows={rows} scope="matching records" onSortChange={()=>setPage(0)}>
            {sorted=><div className={ops.tableScroll}>
              <table className={cn(ops.table,ui.grid,styles.points)} aria-label="Restore points">
                <thead><tr><th>Created (UTC)</th><th>Protection</th><th>Type</th><th>Size</th><th>GFS retention</th><th>Tier</th>
                  <th>Job or policy</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>{sorted.slice(current*pageSize,(current+1)*pageSize).map(p=>{
                  const action=actionLabel(p)
                  return <tr key={p.id}>
                    <td><button type="button" className={ui.titleLink} onClick={()=>updateQuery({point:p.id,properties:null})}>
                      <time dateTime={p.at}>{p.at.slice(0,10)} · {p.at.slice(11,19)}</time>
                    </button></td>
                    <td><Protection kinds={[p.kind]}/></td>
                    <td>{p.pointType||'—'}</td>
                    <td>{bytes(p.sizeBytes)}</td>
                    <td>{p.gfs.join(' · ')||'—'}{p.immutableTill && Date.parse(p.immutableTill)>Date.parse(detail.asOf) &&
                      <span className={styles.lock} title={'Immutable until '+p.immutableTill}><LockKeyhole size={13}/>Immutable</span>}</td>
                    <td>{p.tier||'—'}</td>
                    <td>{p.policyId && label(p) ? <Link className={ui.headerLink} prefetch={false}
                      href={policyHref(detail.object.id,p.policyId,p.sessionId)}>{label(p)}<ArrowUpRight size={12}/></Link> : <span className={ops.neutral}>Unconfirmed</span>}</td>
                    <td><span className={cn(ops.badge,p.corrupted ? ops.danger : p.retrieval==='Retrieving' ? ops.active : ops.success)}>
                      <i className={ops.dot}/>{pointStatus(p)}</span></td>
                    <td>{action==='Restore' || action==='Retrieve' ?
                      <Link prefetch={false} className={styles.restore} href={restoreHref(detail.object.id,p.id)}>{action}<ArrowUpRight size={14}/></Link>
                      : <button type="button" className={ui.headerLink} onClick={()=>updateQuery({point:p.id})}>Details</button>}</td>
                  </tr>
                })}</tbody>
              </table>
            </div>}
          </SortableGrid>
          <Pager page={current} size={pageSize} count={rows.length} label="Restore points" onChange={setPage}/>
        </>}
    </FilterWorkspace>
  </Panel>
}
