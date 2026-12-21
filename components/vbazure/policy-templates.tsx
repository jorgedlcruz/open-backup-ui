'use client'
// Open Backup UI v1.6.0
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ArrowUpRight, Plus, ShieldCheck } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Notice, useEvidence } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import { useScheduleLabel } from './use-schedule-label'
import { type Option, type PolicyTemplate, type TemplateKind, type TemplateList } from '@/lib/vbazure/policy-templates'
import { AzureHeader } from './azure-header'
import { InventoryTable, updateQuery } from './inventory-table'
import { hrefFor, Protection, useAzureFormats } from './presentation'
import { TemplateEditor } from './policy-templates-editor'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './policy-templates.module.css'

const endpoint='/api/vbazure/policy-templates?'
const assignment=(row:PolicyTemplate)=>row.assigned===undefined?'Not reported':row.assigned?'Assigned':'Unassigned'


function TemplateDetails({kind,source,row,close}:{kind:TemplateKind;source:string;row:PolicyTemplate;close:()=>void}) {
  const {t,formatNumber}=useI18n()
  const {stamp}=useAzureFormats()
  const {timing,retention}=useScheduleLabel()
  const query=new URLSearchParams({kind:'sla',source,[kind==='sla'?'slaId':'storageId']:row.id})
  const assignments=useEvidence(useCallback((signal:AbortSignal)=>
    applicationRequest<{policies:Option[];complete:boolean}>(endpoint+new URLSearchParams({kind,source,assignments:row.id}),{signal}),
    [kind,source,row.id]),0)
  return <Sheet open onOpenChange={open=>{if(!open)close()}}>
    <SheetContent className={ui.sheet}>
      <SheetHeader>
        <SheetTitle>{row.name}</SheetTitle>
        <SheetDescription>{kind==='sla'?t('SLA template'):t('Storage profile')}</SheetDescription>
      </SheetHeader>
      <div className={ui.details}>
        {row.description && <p className="break-words">{row.description}</p>}
        <dl className={ui.info}>
          <dt>{t('Protection')}</dt><dd><Protection kinds={row.protection}/></dd>
          {row.met!==undefined && <><dt>{t('Target met')}</dt><dd>{formatNumber(row.met)}%</dd></>}
          {row.missed!==undefined && <><dt>{t('Missed below')}</dt><dd>{formatNumber(row.missed)}%</dd></>}
          {row.cbt!==undefined && <><dt>{t('Changed block tracking')}</dt><dd>{row.cbt?t('Enabled'):t('Disabled')}</dd></>}
          {row.healthCheck!==undefined && <><dt>{t('Health check')}</dt><dd>{row.healthCheck?t('Enabled'):t('Disabled')}</dd></>}
          {row.modified && <><dt>{t('Last modified')}</dt><dd>{stamp(row.modified)} UTC</dd></>}
        </dl>
        {kind==='sla'?<section>
          <h3>{t('Retention & schedule')}</h3>
          {row.schedules.map(rule=><div key={rule.kind+rule.cadence} className={ui.record}>
            <div><strong>{t(rule.kind)} · {t(rule.cadence)}</strong><span className={ui.secondary}>{timing(rule)}</span></div>
            <span>{retention(rule)}</span>
          </div>)}
        </section>:<section>
          <h3>{t('Destinations')}</h3>
          {row.destinations.map((dest,index)=><div key={index} className={ui.record}>
            <div><strong>{dest.name}</strong><span className={ui.secondary}>{[t(dest.kind),dest.target].filter(Boolean).join(' · ')}</span></div>
            <span>{dest.region||t('Default')}</span>
          </div>)}
        </section>}
        <section>
          <h3>{t('Assigned policies')}</h3>
          {assignments.loading && <DataLoading compact/>}
          {(assignments.error || assignments.data?.complete===false) && <Notice>{t('Some policy or session links may be missing.')}</Notice>}
          {assignments.data?.complete && !assignments.data.policies.length && <p className={ui.secondary}>{t('Unassigned')}</p>}
          {assignments.data?.policies.map(p=><Link key={p.id} href={hrefFor('jobs',{policy:p.id})} className={ui.record}>
            <strong className={ui.titleLink}>{p.name}</strong><ArrowUpRight size={15}/>
          </Link>)}
        </section>
        <Button asChild><Link href={'/vbazure/jobs/create?'+query}><ShieldCheck/>{t('Create SLA policy')}</Link></Button>
      </div>
    </SheetContent>
  </Sheet>
}

export function PolicyTemplates({kind}:{kind:TemplateKind}) {
  const {t,formatNumber}=useI18n()
  const {timing,retention}=useScheduleLabel()
  const {stamp}=useAzureFormats()
  const params=useSearchParams()
  const [revision,refresh]=useState(0)
  const [created,setCreated]=useState('')
  const {data,loading,error}=useEvidence(useCallback((signal:AbortSignal)=>
    applicationRequest<TemplateList>(endpoint+'kind='+kind,{signal}),[kind]),revision)
  const sla=kind==='sla'
  const view=sla?'slas':'storage-profiles'
  const selected=data?.templates.find(row=>row.id===params.get('template'))
  const editor=params.get('create')==='1'
  const close=()=>updateQuery({template:null,create:null},true)
  const open=(id:string)=>updateQuery({template:id,create:null})
  const list=data?.templates||[]
  const partial=data && !data.complete
  return <main className={ops.console}>
    <AzureHeader view={view} sourceName={data?.source.name} asOf={data?.asOf} refreshing={loading} onRefresh={()=>refresh(n=>n+1)}/>
    {error && <Notice error>{azureMessage(t,error)}</Notice>}
    {!data && loading && <DataLoading/>}
    {partial && <Notice>{t('The template list is incomplete. Refresh to try again.')}</Notice>}
    {created && <div className={styles.success} role="status"><ShieldCheck size={16}/>{t('Created')} · {created}</div>}
    {data && <InventoryTable<PolicyTemplate> name={view} rows={list} title={sla?t('SLA templates'):t('Storage profiles')}
      placeholder={sla?t('Search SLA templates'):t('Search storage profiles or repositories')}
      search={r=>[r.name,r.id,r.description,...r.protection.map(p=>t(p)),...r.destinations.flatMap(d=>[d.name,d.region||'',d.target||''])]}
      actions={<Button size="sm" disabled={loading||!!error||!!partial} onClick={()=>{setCreated('');updateQuery({create:'1',template:null})}}>
        <Plus/>{sla?t('New SLA'):t('New storage profile')}
      </Button>}
      fields={[
        {key:'assigned',label:t('Assignment'),values:r=>[assignment(r)],display:t},
        {key:'protection',label:t('Protection type'),values:r=>r.protection,display:t},
        ...(!sla?[{key:'repository',label:t('Repository'),values:(r:PolicyTemplate)=>r.destinations.map(d=>d.name)}]:[]),
      ]}
      columns={[
        {id:'name',label:sla?t('SLA'):t('Storage profile'),value:r=>r.name,render:r=><>
          <button className={ui.titleLink} onClick={()=>open(r.id)}>{r.name}</button>
          {r.description && <span className={ui.secondary}>{r.description}</span>}
        </>},
        {id:'protection',label:t('Protection'),value:r=>r.protection.map(p=>t(p)).join(', '),render:r=><Protection kinds={r.protection}/>},
        ...(sla?[
          {id:'schedule',label:t('Retention & schedule'),value:(r:PolicyTemplate)=>r.schedules.map(s=>[t(s.kind),timing(s),retention(s)].join(' · ')).join(', '),
            render:(r:PolicyTemplate)=><div className={styles.stack}>{r.schedules.slice(0,2).map(s=>
              <span key={s.kind+s.cadence}>{t(s.kind)} · {timing(s)} · {retention(s)}</span>)}
              {r.schedules.length>2 && <button className={ui.headerLink} onClick={()=>open(r.id)}>+{formatNumber(r.schedules.length-2)}</button>}
            </div>},
          {id:'target',label:t('SLA target'),value:(r:PolicyTemplate)=>r.met,render:(r:PolicyTemplate)=>r.met!==undefined?formatNumber(r.met)+'%':'—'},
          {id:'modified',label:t('Last modified')+' (UTC)',value:(r:PolicyTemplate)=>r.modified,render:(r:PolicyTemplate)=>stamp(r.modified)},
        ]:[
          {id:'backup',label:t('Backup repository'),value:(r:PolicyTemplate)=>r.destinations.find(d=>!d.region && d.kind==='Backup')?.name},
          {id:'archive',label:t('Archive repository'),value:(r:PolicyTemplate)=>r.destinations.find(d=>!d.region && d.kind==='Archive')?.name},
          {id:'regions',label:t('Regional overrides'),value:(r:PolicyTemplate)=>new Set(r.destinations.map(d=>d.region).filter(Boolean)).size},
        ]),
        {id:'assigned',label:t('Assigned policies'),value:r=>r.count??t(assignment(r)),render:r=>
          <button className={ui.headerLink} onClick={()=>open(r.id)}>{r.count===undefined?t(assignment(r)):formatNumber(r.count)}</button>},
      ]}/>}
    {data && !editor && selected && <TemplateDetails key={data.source.id+selected.id} row={selected} kind={kind} source={data.source.id} close={close}/>}
    {data && editor && !error && !partial && <TemplateEditor key={data.source.id+kind} source={data.source} kind={kind} list={list}
      close={close} done={item=>{
        setCreated(item.name)
        updateQuery({template:item.id,create:null,q:null,assigned:null,protection:null,repository:null},true)
        refresh(n=>n+1)
      }}/>}
  </main>
}
