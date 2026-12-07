'use client'
// Open Backup UI v1.4.0
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { FilterFacet } from '@/components/operations/filter-facet'
import { GridColumnFields, GridViewMenu } from '@/components/operations/filter-fields'
import { Empty, Pager, Panel, SearchBox, Status } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { SortableGrid } from '@/components/ui/sortable-grid'
import { policyDetailHref, policyOutcomes, policyStateLabel, policyTierNames, providerName, workloadName, type CloudPolicy, type PolicyKind, type ReportingPeriod } from '@/lib/cloud-policies/model'
import type { SortColumn } from '@/lib/grid-sort'
import ops from '@/components/operations/operations.module.css'
import styles from './policies.module.css'

type Column = SortColumn<CloudPolicy> & {name:string; render:(row:CloudPolicy)=>ReactNode}
const pageSize = 20

export function PolicyStatus({value}:{value:string}) {
  const {t} = useI18n()
  if (value === 'MissedSla' || value === 'MetSla') {
    return <span className={ops.badge + ' ' + (value === 'MissedSla' ? ops.danger : ops.success)}>
      <span className={ops.dot}/>{t(policyStateLabel(value))}
    </span>
  }
  if (['NotSupported','NotConfigured','NotAvailable','NeverStarted','NeverExecuted','Not reported'].includes(value))
    return <span className={styles.quiet}>{t(policyStateLabel(value))}</span>
  return <Status value={value}/>
}

function PolicyTier({tier}:{tier?:CloudPolicy['tiers'][number]}) {
  const {t,formatNumber} = useI18n()
  if (!tier) return <span className={styles.quiet} aria-label={t('Not reported')} title={t('Not reported')}>—</span>
  return <div className={styles.tierValue}>
    {tier.sla != null && <strong>{formatNumber(tier.sla / 100,{style:'percent',maximumFractionDigits:2})}</strong>}
    <PolicyStatus value={tier.status}/>
  </div>
}

export function PolicyGrid({policies,kind,period}:{policies:CloudPolicy[];kind:PolicyKind;period:ReportingPeriod}) {
  const {t,formatNumber,formatDate} = useI18n()
  const sla = kind === 'sla-based'
  const [search,setSearch] = useState('')
  const [providers,setProviders] = useState<string[]>([])
  const [workloads,setWorkloads] = useState<string[]>([])
  const [states,setStates] = useState<string[]>([])
  const [outcomes,setOutcomes] = useState<string[]>([])
  const [page,setPage] = useState(0)
  const [visible,setVisible] = useState<string[]>(sla
    ? ['type','appliance','Snapshot','Replica','Backup','Archive','description']
    : ['type','appliance','Snapshot','Backup','Archive','last','next'])
  const term = search.trim().toLowerCase()
  const workload = (row:CloudPolicy)=>workloadName(row.workload)
  const state = (row:CloudPolicy)=>row.enabled ? 'Enabled' : 'Disabled'
  const results = (row:CloudPolicy)=>policyOutcomes(row,kind)
  const matches = policies.filter(row=>
    (!providers.length || providers.includes(row.provider)) && (!workloads.length || workloads.includes(workload(row))) &&
    (!states.length || states.includes(state(row))) && (!outcomes.length || results(row).some(value=>outcomes.includes(value))) &&
    [row.name,row.appliance,workload(row),providerName(row.provider),row.description].some(value=>value?.toLowerCase().includes(term)))
  const current = Math.min(page,Math.max(0,Math.ceil(matches.length / pageSize)-1))
  const date = (value?:string) => value && Number.isFinite(Date.parse(value))
    ? <time dateTime={value} className={styles.date}>{formatDate(value,{year:'numeric',month:'short',day:'numeric'})}
      <small>{formatDate(value,{hour:'2-digit',minute:'2-digit'})}</small></time> : <span title={t('Not reported')}>—</span>
  const tiers = sla ? policyTierNames.slice(0,4) : policyTierNames
  const columns:Column[] = [
    {id:'name',name:'Policy name',value:row=>row.name,render:row=><>
      <Link className={styles.policyLink} href={policyDetailHref(kind,period,row.id)}>{row.name}<ArrowRight size={13} aria-hidden/></Link>
      <span className={styles.rowState} data-enabled={row.enabled}>{t(state(row))}</span></>},
    {id:'type',name:'Workload type',value:workload,render:row=><>{workload(row)}<div className={ops.subtext}>{providerName(row.provider)}</div></>},
    {id:'appliance',name:'Appliance',value:row=>row.appliance,render:row=>row.appliance || '—'},
    ...tiers.map(name=>{
      const tier = (row:CloudPolicy)=>row.tiers.find(item=>item.name===name)
      const label = t(name === 'Replica' ? 'Snapshot replica' : name)
      return {id:name,name:sla?t('{tier} SLA',{tier:label}):label,
        value:(row:CloudPolicy)=>sla ? tier(row)?.sla : tier(row)?.status,
        render:(row:CloudPolicy)=><PolicyTier tier={tier(row)}/> }
    }),
    ...(sla ? [] : [
      {id:'last',name:'Last run',kind:'date' as const,value:(row:CloudPolicy)=>row.lastRun,
        render:(row:CloudPolicy)=><>{date(row.lastRun)}{row.result && <div className={ops.subtext}><PolicyStatus value={row.result}/></div>}</>},
      {id:'next',name:'Next run',kind:'date' as const,value:(row:CloudPolicy)=>row.nextRun,render:(row:CloudPolicy)=>date(row.nextRun)},
      {id:'objects',name:'Protected instances',value:(row:CloudPolicy)=>row.protectedCount,
        render:(row:CloudPolicy)=>row.protectedCount == null ? '—' : formatNumber(row.protectedCount)},
    ]),
    {id:'description',name:'Description',value:row=>row.description,render:row=>row.description || '—'},
  ]
  const activeColumns = columns.filter(c=>c.id==='name' || visible.includes(c.id))
  function facet(title:string, values:string[], selected:string[], set:(values:string[])=>void, label:(value:string)=>string) {
    const counts = new Map<string,number>()
    for (const value of values) counts.set(value,(counts.get(value) || 0)+1)
    const options = [...counts].map(([value,count])=>({value,count,label:label(value)})).sort((a,b)=>a.label.localeCompare(b.label))
    return <FilterFacet title={title} options={options} selected={selected} defaultOpen={title==='State'}
      onChange={items=>{set(items);setPage(0)}}/>
  }
  return <Panel title={sla?'SLA-based policies':'Schedule-based policies'} action={<span className={ops.source}>{t('{count} policies',{count:formatNumber(policies.length)})}</span>}>
    <FilterWorkspace label="Filters" activeCount={providers.length+workloads.length+states.length+outcomes.length+(term?1:0)}
      search={<SearchBox label="Search policies" value={search} onChange={s=>{setSearch(s);setPage(0)}}/>}
      onClear={()=>{setSearch('');setStates([]);setProviders([]);setWorkloads([]);setOutcomes([]);setPage(0)}}
      actions={<GridViewMenu><GridColumnFields columns={columns.filter(c=>c.id!=='name')} visible={visible} onChange={setVisible}/></GridViewMenu>}
      filters={<>{facet('State',policies.map(state),states,setStates,t)}
        {facet('Provider',policies.map(row=>row.provider),providers,setProviders,providerName)}
        {facet('Workload type',policies.map(workload),workloads,setWorkloads,value=>value)}
        {facet(sla?'SLA status':'Last result',policies.flatMap(results),outcomes,setOutcomes,value=>t(policyStateLabel(value)))}</>}>
      {matches.length ? <><SortableGrid rows={matches} columns={activeColumns} onSortChange={()=>setPage(0)}>{sorted=>
        <div className={ops.tableScroll}><table className={ops.table+' '+styles.policyGrid}><thead><tr>
          {activeColumns.map(col=><th key={col.id}>{t(col.name)}</th>)}</tr></thead>
          <tbody>{sorted.slice(current*pageSize,(current+1)*pageSize).map(row=><tr key={row.id}>
            {activeColumns.map(col=><td key={col.id}>{col.render(row)}</td>)}</tr>)}</tbody>
        </table></div>}</SortableGrid><Pager label="Policies" page={current} count={matches.length} size={pageSize} onChange={setPage}/></>
        : <Empty>{t(policies.length?'No matching policies.':'No policies of this type were reported by VBR.')}</Empty>}
    </FilterWorkspace>
  </Panel>
}
