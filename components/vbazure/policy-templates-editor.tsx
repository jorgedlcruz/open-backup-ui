'use client'
// Open Backup UI v1.6.0
import { useCallback, useRef, useState } from 'react'
import { Archive, ArrowLeft, ArrowRight, Camera, Check, DatabaseBackup, Loader2, Plus, X } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { DataLoading } from '@/components/ui/data-loading'
import { Notice, useEvidence } from '@/components/investigation/shared'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import { intervals, minuteIntervals, type Placement, type Frequency, type PlacementOptions, type Option,
  type PolicyTemplate, type TemplateKind, type TemplateDraft } from '@/lib/vbazure/policy-templates'
import { Picker } from './restore-placement'
import form from './restore.module.css'
import ui from './azure.module.css'
import styles from './policy-templates.module.css'

const endpoint='/api/vbazure/policy-templates'
type Sla=Extract<TemplateDraft,{kind:'sla'}>
type Storage=Extract<TemplateDraft,{kind:'storage'}>
const emptyTarget=():Placement=>({repository:'',mappings:[]})
const daily=(snapshot:boolean):Frequency=>({interval:snapshot?24:1,unit:'Hour',days:snapshot?7:14})
function initial(kind:TemplateKind):TemplateDraft {
  return kind==='sla'
    ? {kind,name:'',description:'',snapshot:daily(true),backup:daily(false),met:97,missed:0,cbt:true}
    : {kind,name:'',description:'',backup:emptyTarget()}
}

function Count({label,value,change,min=1,max=9999}:{label:string;value:number;change:(n:number)=>void;min?:number;max?:number}) {
  return <label className={form.field}>{label}
    <input type="number" min={min} max={max} required step={1} value={Number.isFinite(value)?value:''}
      onChange={event=>change(event.currentTarget.valueAsNumber)}/>
  </label>
}

function SlaSettings({plan,change}:{plan:Sla;change:(p:Sla)=>void}) {
  const {t,locale}=useI18n()
  return <>
    {(['snapshot','backup'] as const).map(key=>{
      const snapshot=key==='snapshot', current=plan[key]
      const choices=[...(snapshot?minuteIntervals.map(n=>({unit:'Minute' as const,interval:n})):[]),
        ...intervals.map(n=>({unit:'Hour' as const,interval:n}))]
      function update(f?:Frequency) {
        change({...plan,[key]:f,...(!snapshot && !f && {cbt:false,archiveMonths:undefined})})
      }
      return <section className={styles.block} key={key}>
        <label className={styles.toggle}>
          {snapshot?<Camera/>:<DatabaseBackup/>}
          {snapshot?t('Snapshots'):t('Backups')}
          <input type="checkbox" checked={!!current} onChange={e=>update(e.target.checked?daily(snapshot):undefined)}/>
        </label>
        {current && <div className={styles.pair}>
          <label className={form.field}>{t('Frequency')}
            <select value={choices.findIndex(c=>c.unit===current.unit && c.interval===current.interval)}
              onChange={e=>update({...current,...choices[Number(e.target.value)]})}>
              {choices.map((c,index)=><option key={index} value={index}>{t('Every {interval}',{
                interval:c.interval.toLocaleString(locale,{style:'unit',unit:c.unit.toLowerCase(),unitDisplay:'long'}),
              })}</option>)}
            </select>
          </label>
          <Count label={t('Retention (days)')} value={current.days} change={days=>update({...current,days})}/>
        </div>}
        {current && !snapshot && <>
          <label className={form.check}><input type="checkbox" checked={plan.cbt} onChange={e=>change({...plan,cbt:e.target.checked})}/>
            {t('Changed block tracking')}</label>
          {plan.cbt && <p className={ui.secondary}>{t('CBT keeps one additional snapshot.')}</p>}
          <label className={form.check}><input type="checkbox" checked={plan.archiveMonths!==undefined}
            onChange={e=>change({...plan,archiveMonths:e.target.checked?12:undefined})}/>{t('Archive on the first day of each month')}</label>
          {plan.archiveMonths!==undefined && <Count label={t('Retention (months)')} value={plan.archiveMonths} max={999}
            change={archiveMonths=>change({...plan,archiveMonths})}/>}
        </>}
      </section>
    })}
    <section className={styles.block}>
      <h3>{t('SLA target')}</h3>
      <div className={styles.pair}>
        <Count label={t('Target met')+' (%)'} value={plan.met} max={100} change={met=>change({...plan,met})}/>
        <Count label={t('Missed below')+' (%)'} value={plan.missed} min={0} max={99} change={missed=>change({...plan,missed})}/>
      </div>
      {plan.met<=plan.missed && <Notice>{t('The SLA target must be higher than the missed threshold.')}</Notice>}
    </section>
  </>
}

function StorageSettings({plan,options,change}:{plan:Storage;options:PlacementOptions;change:(p:Storage)=>void}) {
  const {t}=useI18n()
  return <>
    {!options.complete && <Notice>{t('Some repositories or regions could not be loaded.')}</Notice>}
    {(['backup','archive'] as const).map(key=>{
      const archive=key==='archive',current=plan[key]
      const repos=options.repositories.filter(r=>r.archive===archive).map(r=>({id:r.id,
        name:[r.name,r.region,t(r.tier),r.immutable?t('Immutable'):'',r.encrypted?t('Encrypted'):''].filter(Boolean).join(' · ')}))
      const update=(target:Placement)=>change({...plan,[key]:target})
      const used=new Set(current?.mappings.map(m=>m.region))
      return <section className={styles.block} key={key}>
        {archive?<label className={styles.toggle}><Archive/>{t('Archive')}
          <input type="checkbox" checked={!!current} disabled={!repos.length}
            onChange={e=>change({...plan,archive:e.target.checked?emptyTarget():undefined})}/></label>
          :<h3 className={styles.toggle}><DatabaseBackup/>{t('Backups')}</h3>}
        {!repos.length && <p className={ui.secondary}>{archive?t('No eligible archive repositories.'):t('No eligible backup repositories.')}</p>}
        {current && repos.length>0 && <>
          <Picker label={t('Default repository')} choices={repos} selected={current.repository} loading={false}
            onChange={repository=>update({...current,repository})}/>
          {current.mappings.map((entry,i)=>{
            const set=(value:typeof entry)=>update({...current,mappings:current.mappings.map((m,j)=>j===i?value:m)})
            return <div className={styles.override} key={i}>
              <Picker label={t('Region')} choices={options.regions.filter(r=>!used.has(r.id)||r.id===entry.region)}
                selected={entry.region} loading={false} onChange={region=>set({...entry,region})}/>
              <Picker label={t('Repository')} choices={repos} selected={entry.repository} loading={false}
                onChange={repository=>set({...entry,repository})}/>
              <Button type="button" size="icon" variant="ghost" aria-label={t('Remove')}
                onClick={()=>update({...current,mappings:current.mappings.filter((_,j)=>i!==j)})}><X/></Button>
            </div>
          })}
          {repos.length>1 && options.regions.length>0 && <Button type="button" variant="outline" size="sm" className="justify-self-start"
            disabled={current.mappings.length>=options.regions.length||used.has('')}
            onClick={()=>update({...current,mappings:[...current.mappings,{region:'',repository:''}]})}>
            <Plus/>{t('Add regional override')}
          </Button>}
        </>}
      </section>
    })}
  </>
}

function Review({draft,options}:{draft:TemplateDraft;options?:PlacementOptions|null}) {
  const {t,locale,formatNumber}=useI18n()
  const every=(frequency:Frequency)=>t('Every {interval}',{interval:frequency.interval.toLocaleString(locale,{
    style:'unit',unit:frequency.unit.toLowerCase(),unitDisplay:'long',
  })})+' · '+frequency.days.toLocaleString(locale,{style:'unit',unit:'day',unitDisplay:'long'})
  const repository=(id:string)=>options?.repositories.find(r=>r.id===id)?.name
  return <>
    <div><h3>{draft.name}</h3><p className={ui.secondary}>{draft.description}</p></div>
    {draft.kind==='sla'?<dl className={ui.info}>
      <dt>{t('Snapshots')}</dt><dd>{draft.snapshot?every(draft.snapshot):t('Disabled')}</dd>
      <dt>{t('Backups')}</dt><dd>{draft.backup?every(draft.backup):t('Disabled')}</dd>
      {draft.backup && <><dt>{t('Changed block tracking')}</dt><dd>{draft.cbt?t('Enabled'):t('Disabled')}</dd></>}
      {draft.archiveMonths && <><dt>{t('Archive')}</dt><dd>{t('Archive on the first day of each month')} · {draft.archiveMonths.toLocaleString(locale,{style:'unit',unit:'month',unitDisplay:'long'})}</dd></>}
      <dt>{t('Target met')}</dt><dd>{formatNumber(draft.met)}%</dd>
      <dt>{t('Missed below')}</dt><dd>{formatNumber(draft.missed)}%</dd>
    </dl>:(['backup','archive'] as const).map(key=>{
      const target=draft[key]
      return target && <section className={styles.block} key={key}>
        <h3>{key==='backup'?t('Backups'):t('Archive')}</h3>
        <div className={ui.record}>{t('Default')}<strong>{repository(target.repository)}</strong></div>
        {target.mappings.map(m=><div key={m.region} className={ui.record}>
          {options?.regions.find(r=>r.id===m.region)?.name}<strong>{repository(m.repository)}</strong>
        </div>)}
      </section>
    })}
  </>
}

export function TemplateEditor({kind,source,list,close,done}:{
  kind:TemplateKind;source:Option;list:PolicyTemplate[];close:()=>void;done:(item:PolicyTemplate)=>void
}) {
  const {t}=useI18n()
  const [draft,change]=useState(()=>initial(kind))
  const [review,setReview]=useState(false)
  const [busy,setBusy]=useState(false)
  const [uncertain,setUncertain]=useState(false)
  const [error,setError]=useState('')
  const lock=useRef(false)
  const {data:options,error:readError,loading}=useEvidence(useCallback((signal:AbortSignal)=>kind==='storage'
    ? applicationRequest<PlacementOptions>(endpoint+'?'+new URLSearchParams({kind,source:source.id,options:'1'}),{signal})
    : Promise.resolve(null),[kind,source.id]),0)
  const duplicate=list.some(r=>r.name.toLowerCase()===draft.name.trim().toLowerCase())
  const configured=draft.kind==='sla'
    ? (draft.snapshot||draft.backup) && draft.met>draft.missed
    : options && [draft.backup,draft.archive].every(plan=>!plan||plan.repository && plan.mappings.every(m=>m.region && m.repository))
  const ready=!!draft.name.trim() && !duplicate && !!configured
  const title=kind==='sla'?t('New SLA'):t('New storage profile')
  async function create() {
    if(lock.current || !review || !ready)return
    lock.current=true;setBusy(true);setError('')
    try {
      const response=await applicationRequest<{created:PolicyTemplate}>(endpoint,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:source.id,draft,confirmed:true}),
      })
      done(response.created)
    } catch(err) {
      if(err instanceof ApplicationRequestError && err.uncertain===false) {
        setError(err.message);lock.current=false
      } else {
        setError('Creation could not be confirmed. Refresh the list before trying again.');setUncertain(true)
      }
      setBusy(false)
    }
  }
  return <Sheet open onOpenChange={open=>{if(!open && !busy)close()}}>
    <SheetContent className={ui.sheet+' '+styles.sheet}>
      <SheetHeader>
        <SheetTitle>{title}</SheetTitle>
        <SheetDescription>{source.name} · {review?t('Review'):t('Settings')}</SheetDescription>
      </SheetHeader>
      <form onSubmit={e=>{e.preventDefault();if(!review && ready)setReview(true)}} className={styles.form}>
        <div key={String(review)} className={ui.details+' '+styles.body}>
          {review?<Review draft={draft} options={options}/>:<>
            <label className={form.field}>{t('Name')}
              <input required maxLength={255} value={draft.name} onChange={e=>change({...draft,name:e.target.value})}/>
            </label>
            {duplicate && <Notice>{t('Choose a different name. This template already exists or is being created.')}</Notice>}
            <label className={form.field}>{t('Description')}
              <textarea rows={2} maxLength={2048} value={draft.description} onChange={e=>change({...draft,description:e.target.value})}/>
            </label>
            {draft.kind==='sla'?<SlaSettings plan={draft} change={change}/>:readError?<Notice>{azureMessage(t,readError)}</Notice>
              :loading || !options?<DataLoading compact/>:<StorageSettings plan={draft} options={options} change={change}/>}
          </>}
          {error && <div role="alert"><Notice>{azureMessage(t,error)}</Notice></div>}
        </div>
        <footer className={styles.footer}>
          <Button type="button" variant="outline" disabled={busy} onClick={()=>{
            if(!review||uncertain)close()
            else {setReview(false);setError('')}
          }}>{review && !uncertain?<><ArrowLeft/>{t('Back')}</>:t('Cancel')}</Button>
          {review?<Button key="create" type="button" disabled={busy||uncertain||!ready} onClick={create}>
            {busy?<Loader2 className="animate-spin"/>:<Check/>}{kind==='sla'?t('Create SLA'):t('Create storage profile')}
          </Button>:<Button key="review" type="submit" disabled={!ready}>{t('Review')}<ArrowRight/></Button>}
        </footer>
      </form>
    </SheetContent>
  </Sheet>
}
