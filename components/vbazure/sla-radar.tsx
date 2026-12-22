'use client'
// Open Backup UI v1.6.0
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ArrowUpRight, CircleAlert, CircleCheck, CircleDashed, Clock3 } from 'lucide-react'
import { Empty, Notice, Pager, Panel, SearchBox, useEvidence } from '@/components/investigation/shared'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { FilterFacet } from '@/components/operations/filter-facet'
import { FilterFields } from '@/components/operations/filter-fields'
import { useI18n } from '@/components/providers/i18n-provider'
import { DataLoading } from '@/components/ui/data-loading'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { applicationRequest } from '@/lib/api/application-request'
import { slaFindings, type SlaReport, type SlaSchedule, type SlaPeriod, type SlaInstance } from '@/lib/vbazure/sla'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { hrefFor, Metric, Protection, useAzureFormats } from './presentation'
import ops from '@/components/operations/operations.module.css'
import azure from './azure.module.css'
import styles from './sla.module.css'

type Response = {data:SlaReport; source:{name:string; id:string}}
type Selected = {row:SlaSchedule; period:SlaPeriod}
const names = {MetSla:'Met SLA', MissedSla:'Missed SLA', Removed:'Removed', NotExecuted:'Not executed', Unknown:'Unknown'}
function useSlaFormat() {
  const { t, locale, formatNumber } = useI18n()
  const percent = (value?:number) => value == null ? '—' : formatNumber(value / 100, {style:'percent',maximumFractionDigits:2})
  const range = (from:string,to:string) => new Intl.DateTimeFormat(locale,{
    month:'short',day:'numeric',year:'numeric',timeZone:'UTC',
  }).formatRange(new Date(from),new Date(to))
  return { t, locale, percent, range }
}
const objectId = (vm:SlaInstance) => 'virtualMachines:' + vm.resourceId

async function load<T>(query:URLSearchParams, signal:AbortSignal):Promise<T> {
  while (true) {
    signal.throwIfAborted()
    const data = await applicationRequest<T | {pending:true}>('/api/vbazure/sla?' + query, {signal})
    if (!(typeof data === 'object' && data && 'pending' in data)) return data as T
    query.delete('refresh')
    await new Promise(resolve=>setTimeout(resolve,1000))
  }
}

function Result({status}:{status:SlaPeriod['status']}) {
  const { t } = useI18n()
  const color = status === 'MetSla' ? ops.success : status === 'MissedSla' ? ops.danger : ops.neutral
  return <span className={ops.badge + ' ' + color}><i className={ops.dot}/>{t(names[status])}</span>
}

function VmLink({vm}:{vm:SlaInstance}) {
  return vm.resourceId && vm.status !== 'Removed'
    ? <Link className={azure.titleLink} href={hrefFor('objects',{object:objectId(vm)})}>{vm.name}</Link>
    : <span>{vm.name}</span>
}

function PeriodDetails({row, period, days, close}:Selected & {days:number; close:()=>void}) {
  const { number } = useAzureFormats()
  const { t, percent, range } = useSlaFormat()
  const fetchData = useCallback((signal:AbortSignal) => load<{instances:SlaInstance[]}>(new URLSearchParams({
    schedule:row.id, from:period.from, to:period.to, days:String(days),
  }),signal),[row.id,period.from,period.to,days])
  const {data,error,loading} = useEvidence(fetchData,0)
  const [page,setPage] = useState(0)
  const instances = data?.instances.slice().sort((a,b)=>Number(b.status==='MissedSla')-Number(a.status==='MissedSla')
    || (b.missed??0)-(a.missed??0)) ?? []
  const filters = {policy:row.policy,protection:row.kind,days:'30'}
  return <Sheet open onOpenChange={open=>{if(!open) close()}}>
    <SheetContent className={azure.sheet}>
      <SheetHeader>
        <SheetTitle>{row.name}</SheetTitle>
        <SheetDescription>{t(row.kind)} · {range(period.from,period.to)} UTC</SheetDescription>
      </SheetHeader>
      <div className={azure.details}>
        <dl className={azure.info}>
          <dt>{t('Period result')}</dt><dd><Result status={period.status}/></dd>
          <dt>{t('Achieved')}</dt><dd>{percent(period.percent)}</dd>
          <dt>{t('Target')}</dt><dd>{percent(row.target)}</dd>
          <dt>{t('VMs assessed')}</dt><dd>{number(period.processed)}</dd>
        </dl>
        <div className={azure.line}>
          <Link className={azure.headerLink} href={hrefFor('jobs',{policy:row.policy})}>{t('View details')} <ArrowUpRight size={14}/></Link>
          <Link className={azure.headerLink} href={hrefFor('atlas',filters)}>{t('Object Atlas')} <ArrowUpRight size={14}/></Link>
          <Link className={azure.headerLink} href={hrefFor('sessions',period.from===period.to ? {...filters,date:period.to} : filters)}>
            {period.from===period.to ? t('Sessions') : t('Policy sessions')} <ArrowUpRight size={14}/></Link>
        </div>
        <section>
          <h3>{t('VM results')}</h3>
          {loading ? <DataLoading status={t('Loading…')}/> : error ? <Notice>{error}</Notice> :
          instances.length ? <>
            {instances.slice(page*20,page*20+20).map(vm=><div className={azure.record} key={vm.id}>
              <div><VmLink vm={vm}/><span className={azure.secondary}>
                {t('Planned')} {number(vm.planned)} · {t('Success')} {number(vm.successful)} · {t('Missed')} {number(vm.missed)}
              </span></div>
              <div><Result status={vm.status}/> <strong>{percent(vm.percent)}</strong></div>
            </div>)}
            {instances.length>20 && <Pager label={t('VM results')} page={page} onChange={setPage} size={20} count={instances.length}/>}
          </> : <Empty>{t('No data')}</Empty>}
        </section>
      </div>
    </SheetContent>
  </Sheet>
}

function Calendar({rows, dates, select}:{rows:SlaSchedule[];dates:string[];select:(item:Selected)=>void}) {
  const { number } = useAzureFormats()
  const [page,setPage] = useState(0)
  const { t, locale, percent, range } = useSlaFormat()
  const current = Math.min(page,Math.max(0,Math.ceil(rows.length/25)-1))
  const week = dates.length === 7
  if (!rows.length) return <Empty>{t('No matches')}</Empty>
  return <>
    <div className={styles.scroll}>
      <table className={styles.calendar} data-week={week} aria-label={t('SLA by protection schedule')}>
        <thead><tr>
          <th>{t('Job or policy')} / {t('Protection')}</th><th>{t('SLA status')}</th>
          {dates.map(day=><th key={day} title={day}>
            <small>{new Date(day).toLocaleDateString(locale,{weekday:week?'short':'narrow',timeZone:'UTC'})}</small>
            {Number(day.slice(-2))}
          </th>)}
          <th>{t('Met / rated')}</th>
        </tr></thead>
        <tbody>{rows.slice(current*25,current*25+25).map(row=>{
          const met = row.periods.filter(p=>p.status==='MetSla').length
          const rated = met + row.periods.filter(p=>p.status==='MissedSla').length
          return <tr key={row.id}>
            <td><Link href={hrefFor('jobs',{policy:row.policy})} className={azure.titleLink} title={row.name}>{row.name}</Link>
              <div className={styles.name}><Protection kinds={[row.kind]}/>{row.enabled===false && t('Disabled')}
                {row.template && <span title={row.template}>{row.template}</span>}</div></td>
            <td><Result status={row.current}/>
              <span className={azure.secondary}>{percent(row.percent)} · {t('Target')} {percent(row.target)}</span></td>
            {dates.map(day=>{
              const periods = row.periods.filter(p=>p.to===day)
              return <td key={day}>{periods.length ? periods.map(period=>{
                const label = [range(period.from,period.to), t(names[period.status]), percent(period.percent),
                  t('VMs assessed') + ' ' + number(period.processed)].join(' · ')
                return <Tooltip key={period.from}>
                  <TooltipTrigger asChild>
                    <button type="button" data-result={period.status} aria-label={row.name+' · '+t(row.kind)+' · '+label}
                      onClick={()=>select({row,period})}>
                      {week ? percent(period.percent) : period.status==='MissedSla' ? '×' : period.status==='MetSla' ? '✓' : '?'}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{label}</TooltipContent>
                </Tooltip>
              }) : <span className={styles.missing} title={t('No period ends on this date')}>–</span>}</td>
            })}
            <td>{rated ? <strong>{met} / {rated}</strong> : '—'}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
    {rows.length > 25 && <Pager label={t('schedules')} page={current} count={rows.length} size={25} onChange={setPage}/>}
  </>
}

function Results({report}:{report:SlaReport}) {
  const { number } = useAzureFormats()
  const { t, percent, range } = useSlaFormat()
  const query = useSearchParams()
  const [selected,setSelected] = useState<Selected>()
  const {schedules,dates} = report
  const days = dates.length
  const policies = new Map(schedules.map(row=>[row.policy,row.name]))
  const periods = schedules.flatMap(row=>row.periods)
  const met = periods.filter(p=>p.status==='MetSla').length
  const missed = periods.filter(p=>p.status==='MissedSla').length
  const empty = schedules.filter(row=>slaFindings(row).includes('No period data')).length
  const needle = query.get('find')??''
  const fields = [
    {id:'finding',title:t('Findings'),values:slaFindings},
    {id:'kind',title:t('Protection type'),values:(row:SlaSchedule)=>[row.kind]},
    {id:'policy',title:t('Job or policy'),values:(row:SlaSchedule)=>[row.policy]},
    {id:'template',title:t('SLA template'),values:(row:SlaSchedule)=>[row.template]},
  ].map(f=>{
    const counts = new Map<string,number>()
    for (const row of schedules) for (const key of f.values(row)) if (key) counts.set(key,(counts.get(key)??0)+1)
    const options = Array.from(counts,([value,count])=>({value,count,label:f.id==='policy'?policies.get(value)??value:f.id==='template'?value:t(value)}))
    return {...f,options,selected:query.getAll(f.id)}
  })
  const active = fields.reduce((n,f)=>n+f.selected.length,Number(!!needle))
  const filtered = schedules.filter(row=>[row.name,row.template,...row.instances.map(i=>i.name)].some(
    value=>value.toLowerCase().includes(needle.trim().toLowerCase())) &&
    fields.every(f=>!f.selected.length || f.values(row).some(v=>f.selected.includes(v))))
  const instances = filtered.flatMap(row=>row.instances.map(vm=>({...vm,policy:row.policy,kind:row.kind,policyName:row.name})))
    .sort((a,b)=>Number(b.status==='MissedSla')-Number(a.status==='MissedSla') || (b.missed??0)-(a.missed??0))
  const href = (finding:string)=>'/vbazure/sla?'+new URLSearchParams({days:String(days),finding})
  const window = range(dates[0],dates[days-1]) + ' UTC'
  return <>
    {report.warnings.length>0 && <details className={ops.warnings}><summary>{t('Partial SLA reports')} ({report.warnings.length})</summary>
      <ul>{report.warnings.map(w=><li key={w}>{w.includes(' · ') ? w.slice(0,w.lastIndexOf(' · ')+3) + t(w.slice(w.lastIndexOf(' · ')+3)) : t(w)}</li>)}</ul></details>}
    {!schedules.length ? <Empty>{t('No SLA-based VM policies reported.')} <Link className={azure.titleLink} href="/vbazure/jobs">{t('Jobs & policies')}</Link></Empty> : <>
      <div className={ops.metrics}>
        <Metric title={t('SLA-based policies')} icon={Clock3} value={policies.size} note={t('Schedules') + ' ' + number(schedules.length)} href="/vbazure/jobs?mode=SLA"/>
        <Metric title={t('Periods within SLA')} icon={CircleCheck} value={met+missed?percent(100*met/(met+missed)):'—'}
          note={number(met) + ' / ' + number(met+missed) + ' · ' + t('Rated periods')} tone={met+missed?'success':'other'} href={href('Met period')}/>
        <Metric title={t('Missed periods')} icon={CircleAlert} value={missed} tone={missed?'failed':'other'}
          note={t('Affected schedules') + ' ' + number(schedules.filter(row=>row.periods.some(p=>p.status==='MissedSla')).length)} href={href('Missed period')}/>
        <Metric title={t('No period data')} icon={CircleDashed} value={empty} tone={empty?'warning':'other'}
          note={t('Schedules')} href={href('No period data')}/>
      </div>
      <Panel title={t('SLA by protection schedule')} subtitle={window}
        action={<span className={ops.smallTag}>{t('{count} matching',{count:filtered.length})}</span>}>
        <FilterWorkspace label={t('SLA filters')} activeCount={active} onClear={()=>updateQuery({find:null,finding:null,policy:null,kind:null,template:null})}
          search={<SearchBox label={t('Search schedules by policy, template or VM')} value={needle} onChange={find=>updateQuery({find},true)}/>}
          filters={<FilterFields>{fields.map(f=><FilterFacet key={f.id} title={f.title} options={f.options} selected={f.selected}
            singleLine defaultOpen={f.id==='finding'||f.id==='kind'} onChange={values=>updateQuery({[f.id]:values})}/>)}</FilterFields>}>
          <div className={styles.legend}><span data-result="MetSla">{t('Met SLA')}</span><span data-result="MissedSla">{t('Missed SLA')}</span>
            <span>{t('Unrated')}</span><span>– {t('No period ends on this date')}</span></div>
          <Calendar key={fields.map(f=>f.selected.join()).join('/')+needle} rows={filtered} dates={dates} select={setSelected}/>
        </FilterWorkspace>
      </Panel>
      <div className={styles.instances}>
        <InventoryTable name="sla-results" title={t('VM compliance')} rows={instances}
          subtitle={window}
          search={r=>[r.name,r.policyName,r.resourceId]} placeholder={t('Search')}
          fields={[
            {key:'status',label:t('VM result'),values:r=>[r.status],display:value=>t(names[value as SlaPeriod['status']]??value)},
            {key:'points',label:t('Missed points'),values:r=>r.missed==null?['Unknown']:r.missed>0?['With misses']:['No misses'],display:value=>t(value)},
          ]}
          columns={[
            {id:'name',label:t('Virtual machine'),value:r=>r.name,render:r=><VmLink vm={r}/>},
            {id:'policy',label:t('Job or policy'),value:r=>r.policyName,render:r=><Link className={azure.titleLink} href={hrefFor('jobs',{policy:r.policy})}>{r.policyName}</Link>},
            {id:'kind',label:t('Protection'),value:r=>r.kind,render:r=><Protection kinds={[r.kind]}/>},
            {id:'status',label:t('VM result'),value:r=>names[r.status],render:r=><Result status={r.status}/>},
            {id:'percent',label:t('Achieved'),value:r=>r.percent,render:r=>percent(r.percent)},
            {id:'planned',label:t('Planned'),value:r=>r.planned},
            {id:'created',label:t('Success'),value:r=>r.successful},
            {id:'missed',label:t('Missed'),value:r=>r.missed,render:r=><strong className={r.missed?ops.warning:''}>{number(r.missed)}</strong>},
          ]}/>
      </div>
      {selected && <PeriodDetails {...selected} days={days} close={()=>setSelected(undefined)}/>}
    </>}
  </>
}

function Radar({days}:{days:string}) {
  const { t } = useI18n()
  const [revision,refresh] = useState(0)
  const fetchData = useCallback((signal:AbortSignal)=>{
    const query = new URLSearchParams({days})
    if (revision) query.set('refresh','1')
    return load<Response>(query,signal)
  },[days,revision])
  const {data,error,loading} = useEvidence(fetchData,revision)
  return <div className={ops.console}>
    <AzureHeader view="sla" sourceName={data?.source.name} asOf={data?.data.asOf}
      refreshing={loading} onRefresh={()=>refresh(n=>n+1)}
      actions={<label className={azure.selector}>{t('Time window')}<select value={days} onChange={e=>updateQuery({days:e.target.value})}>
        <option value="7">{t('7 days')}</option><option value="30">{t('30 days')}</option></select></label>}/>
    {error ? <Notice error>{error}</Notice> : data ? <Results key={data.data.asOf} report={data.data}/> :
      <DataLoading status={t('Loading…')}/>}
  </div>
}

export function SlaRadar() {
  const days = useSearchParams().get('days') === '30' ? '30' : '7'
  return <Radar key={days} days={days}/>
}
