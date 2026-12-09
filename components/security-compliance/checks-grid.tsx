'use client'
// Open Backup UI v1.5.0
import { Fragment, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, ChevronDown, ShieldAlert, ShieldCheck, CircleHelp, CircleMinus, Play, Search } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Pager, Empty, Panel } from '@/components/investigation/shared'
import { SortableGrid } from '@/components/ui/sortable-grid'
import { Button } from '@/components/ui/button'
import type { SortColumn } from '@/lib/grid-sort'
import { checkFilter, groups, pendingRun, statuses, type ComplianceData, type SecurityCheck } from '@/lib/security-compliance/model'
import type { Review } from './action-review'
import { FindingRemediation } from './finding-remediation'
import { fixMethod, methodLabels } from '@/lib/security-compliance/control-review'
import { RemediationGuide } from './remediation-guide'
import ops from '@/components/operations/operations.module.css'
import styles from './compliance.module.css'

const tiles = [
  {key:'Violation',label:'Not implemented',Icon:ShieldAlert},
  {key:'OK',label:'Passed',Icon:ShieldCheck},
  {key:'Suppressed',label:'Excluded',Icon:CircleMinus},
  {key:'Other',label:'Other checks',Icon:CircleHelp},
]
export function CheckStatus({value}:{value:string}) {
  const {t} = useI18n()
  return <span className={styles.status} data-status={value}><i aria-hidden="true"/>{t(statuses[value] || value)}</span>
}
export function ChecksGrid({data, disabled, onReview, refresh}:{
  data:ComplianceData; disabled:boolean; onReview:(view:Review)=>void; refresh:()=>void
}) {
  const {t,formatNumber} = useI18n()
  const {checks}=data
  const [expanded, setExpanded] = useState<string | null>(null)
  const [status,setStatus]=useState(''),[group,setGroup]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(0)
  const [method,setMethod]=useState('')
  const scope = [...new Set(checks.map(c => c.group).filter((value):value is string => !!value))]
  const chooseStatus = (value:string) => {setStatus(value);if(value!=='Violation')setMethod('');setPage(0)}
  const counts = new Map<string,number>()
  for (const check of checks) counts.set(checkFilter(check),(counts.get(checkFilter(check)) || 0) + 1)
  const rows=checks.filter(c => (!status || status === c.status || (status === 'Other' && checkFilter(c) === 'Other'))
    && (!method || method === fixMethod(c,data.revision)) && (!group || group === c.group) && [c.bestPractice,c.note,t(statuses[c.status] || c.status)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b) => a.bestPractice.localeCompare(b.bestPractice))
  const columns:SortColumn<SecurityCheck>[]=[{id:'name',value:c=>c.bestPractice},{id:'group',value:c=>t(groups[c.group || ''] || c.group || '')},{id:'status',value:c=>t(statuses[c.status] || c.status)}]
  const size=15, safePage=Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1))
  return <>
    <div className={ops.metrics}>{tiles.map(({key,label,Icon}) => <button type="button" key={key} className={ops.metric+' '+(status===key?ops.metricSelected:'')}
      aria-pressed={status===key} onClick={()=>chooseStatus(status===key?'':key)}>
      <span className={ops.metricLabel}>{t(label)}<Icon size={17}/></span><strong className={ops.metricValue}>{formatNumber(counts.get(key) || 0)}</strong></button>)}</div>
    <Panel title="Security checks">
      <div className={styles.filters}>
        <label className={styles.search}><Search size={15}/><input aria-label={t('Search checks')} placeholder={t('Search checks')} value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/></label>
        <label>{t('Status')} <select value={status} onChange={e=>chooseStatus(e.target.value)}><option value="">{t('All')}</option>{Object.entries(statuses).map(([k,v])=><option key={k} value={k}>{t(v)}</option>)}<option value="Other">{t('Other checks')}</option></select></label>
        {scope.length>0 && <label>{t('Group')} <select value={group} onChange={e=>{setGroup(e.target.value);setPage(0)}}><option value="">{t('All')}</option>{scope.map(g=><option key={g} value={g}>{t(groups[g] || g)}</option>)}</select></label>}
        <label>{t('Remediation')} <select value={method} onChange={e=>{setMethod(e.target.value);if(e.target.value)setStatus('Violation');setPage(0)}}>
          <option value="">{t('All')}</option>{Object.entries(methodLabels).map(([key,value])=><option value={key} key={key}>{t(value)}</option>)}</select></label>
      </div>
      {rows.length>0 ? <><div className={ops.tableScroll}><SortableGrid rows={rows} columns={columns} onSortChange={()=>setPage(0)}>{sorted=><table className={ops.table+' '+styles.checkTable}>
        <thead><tr><th>{t('Check')}</th><th className={styles.groupColumn}>{t('Group')}</th><th>{t('Status')}</th><th scope="col">{t('Actions')}</th></tr></thead>
        <tbody>{sorted.slice(safePage*size,(safePage+1)*size).map(row=>{
          const isOpen=expanded===row.id, panelId='guidance-'+row.id, titleId='check-'+row.id
          const mode=fixMethod(row,data.revision), disclosure=t(mode ? methodLabels[mode] : 'View guidance'), groupLabel=t(groups[row.group || ''] || row.group || '—')
          return <Fragment key={row.id}><tr>
            <td><Link className={styles.checkLink} id={titleId} href={'/vbr/security-compliance/'+row.id}>{row.bestPractice}<ArrowRight size={14} aria-hidden/></Link>
              {row.group&&<small className={styles.mobileGroup}>{groupLabel}</small>}</td>
            <td className={styles.groupColumn}>{groupLabel}</td><td><CheckStatus value={row.status}/></td>
            <td><Button type="button" variant="outline" size="sm" className={mode==='inline'?styles.inlineFix:undefined} aria-expanded={isOpen} aria-controls={isOpen?panelId:undefined}
              aria-label={disclosure+' · '+row.bestPractice} onClick={()=>setExpanded(isOpen?null:row.id)}>
              {disclosure}<ChevronDown size={14} className={isOpen?styles.chevronOpen:undefined} aria-hidden/></Button></td>
          </tr>{isOpen&&<tr><td colSpan={4} className={styles.guidanceCell}>
            <section id={panelId} aria-labelledby={titleId} className={styles.rowGuidance}>
              {row.note&&<p className={styles.checkNote}><strong>{t('Note')}</strong> {row.note}</p>}
              <FindingRemediation check={row} data={data} disabled={disabled} onApplied={refresh}/>
              <RemediationGuide check={row} compact/>
              <div className={styles.buttons+' '+styles.checkActions}>
                {row.status!=='Suppressed'&&<Button type="button" size="sm" variant="outline" disabled={disabled||pendingRun(data.lastRun?.state)}
                  onClick={()=>onReview({kind:'analyze',data})}><Play size={14} aria-hidden/>{t(pendingRun(data.lastRun?.state)?'Scan in progress':'Run analyzer')}</Button>}
                <Button type="button" size="sm" variant="ghost" disabled={disabled}
                  onClick={()=>onReview({kind:row.status==='Suppressed'?'reset':'exclude',check:row,data})}>
                  {t(row.status==='Suppressed'?'Include check':'Exclude check')}</Button>
              </div>
            </section>
          </td></tr>}</Fragment>
        })}</tbody>
      </table>}</SortableGrid></div><Pager page={safePage} count={rows.length} size={size} onChange={setPage} label="checks"/></>:<Empty>{t(checks.length?'No checks match these filters.':'VBR has no analyzer results yet.')}</Empty>}
    </Panel>
  </>
}
