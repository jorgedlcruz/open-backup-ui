'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { ArrowUpRight, Camera, DatabaseBackup, RefreshCw, SlidersHorizontal } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { PolicyOptions, PolicyChoice } from '@/lib/vbazure/policy-create'
import { runHours, type Plan, type Editor } from '@/lib/vbazure/policy-editor'
import { Picker } from './restore-placement'
import { useScheduleLabel } from './use-schedule-label'
import base from './restore.module.css'
import styles from './policy-wizard.module.css'

type Props={editor:Editor; options:PolicyOptions; change:(fields:Partial<Editor>)=>void}
function useChoiceDetail() {
  const {t}=useI18n()
  const {percent}=useScheduleLabel()
  const detail=(item:PolicyChoice)=>item.target!==undefined?percent(item.target):
    [item.detail,item.tier && t(item.tier)].filter(Boolean).join(' · ')
  const choices=(items:PolicyChoice[])=>items.map(item=>({...item,resourceGroupName:detail(item)}))
  return {choices,detail}
}

function useClock() {
  const {t,formatDate,formatNumber}=useI18n()
  const time=(hour:number)=>formatDate(new Date(Date.UTC(2026,0,1,hour)),{timeZone:'UTC',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  const frequency=(interval:number)=>interval===24 ? t('Once a day') : interval===1 ? t('Every hour') :
    t('Every {count} hours',{count:formatNumber(interval)})
  return {time,frequency}
}

function Schedule({type,plan,change}:{type:'snapshot'|'backup';plan:Plan;change:(plan:Plan)=>void}) {
  const {t}=useI18n()
  const {time,frequency}=useClock()
  const snapshots=type==='snapshot'
  const title=snapshots?t('Snapshots'):t('Backups')
  const Icon=snapshots?Camera:DatabaseBackup
  return <div className={styles.plan}>
    <div className={styles.planTitle}>
      <Icon size={16}/><strong>{title}</strong>
      <Switch checked={plan.on} aria-label={title} onCheckedChange={on=>change({...plan,on})}/>
    </div>
    {plan.on && <div className={styles.trio}>
      <label className={base.field}>{t('Frequency')}
        <select aria-label={snapshots?t('Snapshot frequency'):t('Backup frequency')} value={plan.interval}
          onChange={e=>{const interval=Number(e.target.value);change({...plan,interval,hour:plan.hour%interval})}}>
          {[24,12,8,6,4,3,2,1].map(n=><option key={n} value={n}>{frequency(n)}</option>)}
        </select>
      </label>
      <label className={base.field}>{t('Starts at')}
        <select aria-label={title+' · '+t('Starts at')} value={plan.hour} disabled={plan.interval===1}
          onChange={e=>change({...plan,hour:Number(e.target.value)})}>
          {Array.from({length:plan.interval},(_,h)=><option key={h} value={h}>{time(h)}</option>)}
        </select>
      </label>
      <label className={base.field}>{snapshots?t('Snapshots to keep'):t('Backup retention (days)')}
        <input required type="number" min={1} max={snapshots?1000:9999} value={plan.keep}
          onChange={e=>change({...plan,keep:e.target.value})}/>
      </label>
    </div>}
    {plan.on && <div className={styles.hours} aria-label={title} role="img" title={runHours(plan).map(time).join(', ')}>
      {Array.from({length:24},(_,hour)=><i key={hour} data-run={(hour-plan.hour)%plan.interval===0}/>)}
    </div>}
  </div>
}

function Classic({editor,options,change}:Props) {
  const {t}=useI18n()
  const {choices}=useChoiceDetail()
  return <>
    <div className={styles.row}>
      <div className={base.modes}>
        {[false,true].map(weekdaysOnly=><button type="button" key={String(weekdaysOnly)}
          aria-pressed={editor.weekdaysOnly===weekdaysOnly} onClick={()=>change({weekdaysOnly})}>
          {weekdaysOnly?t('Weekdays'):t('Every day')}
        </button>)}
      </div>
      <small>{t('Time zone')} · {options.timeZone||'—'}</small>
    </div>
    <Schedule type="snapshot" plan={editor.snapshots} change={snapshots=>change({snapshots})}/>
    <Schedule type="backup" plan={editor.backups} change={backups=>change({backups})}/>
    {editor.backups.on && <>
      <Picker label={t('Backup repository')} loading={false} choices={choices(options.repositories)}
        selected={editor.repositoryId} onChange={repositoryId=>change({repositoryId})}/>
      {!options.repositories.length && <div className={base.impact} data-risk>{t('No eligible backup repositories.')}</div>}
    </>}
    {!editor.snapshots.on && !editor.backups.on && <div className={base.impact} data-risk>{t('Enable snapshots or backups.')}</div>}
  </>
}

export function SlaRules({sla}:{sla?:PolicyChoice}) {
  const {t}=useI18n()
  const {timing,retention}=useScheduleLabel()
  if(!sla?.schedules?.length)return null
  return <div className={styles.rules}>
    {sla.schedules.map(rule=><div key={rule.kind+rule.cadence}>
      <strong>{t(rule.kind)}</strong><span>{timing(rule)}</span><span>{t('Retention')} · {retention(rule)}</span>
    </div>)}
  </div>
}

function Sla({editor,options,change,reload,busy}:Props & {reload:()=>void;busy:boolean}) {
  const {t}=useI18n()
  const {choices}=useChoiceDetail()
  const sla=options.slas.find(item=>item.id===editor.slaId)
  const available=options.storage.filter(item=>!sla?.requiresArchive||item.hasArchive)
  const storage=available.find(item=>item.id===editor.storageId)
  return <>
    <div className={styles.row}>
      <Link target="_blank" rel="noopener" href="/vbazure/jobs/slas?create=1">{t('New SLA')}<ArrowUpRight size={14}/></Link>
      <Link target="_blank" rel="noopener" href="/vbazure/jobs/storage-profiles?create=1">{t('New storage profile')}<ArrowUpRight size={14}/></Link>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={reload}>
        <RefreshCw className={busy?'animate-spin':''}/>{t('Refresh options')}
      </Button>
    </div>
    <Picker label={t('SLA template')} choices={choices(options.slas)} selected={editor.slaId} loading={busy}
      onChange={slaId=>change({slaId})}/>
    {!options.slas.length && <p className={base.muted}>{t('No SLA templates found.')}</p>}
    <SlaRules sla={sla}/>
    {sla?.requiresStorage && <>
      <Picker label={t('Storage profile')} choices={choices(available)} selected={storage?.id} loading={busy}
        onChange={storageId=>change({storageId})}/>
      {storage?.detail && <div className={styles.row}><DatabaseBackup size={15}/>{storage.detail}</div>}
      {!available.length && <div className={base.impact} data-risk>{sla.requiresArchive ?
        t('Select a profile with an archive repository.') : t('No storage profiles found.')}</div>}
    </>}
  </>
}

export function PolicyProtection(props:Props & {reload:()=>void;busy:boolean}) {
  const {editor,change}=props
  const {t}=useI18n()
  return <>
    {editor.kind==='classic'?<Classic {...props}/>:<Sla {...props}/>}
    <div className={styles.planTitle}>
      <strong>{t('Enable policy on creation')}</strong>
      <Switch checked={editor.enabled} aria-label={t('Enable policy on creation')} onCheckedChange={enabled=>change({enabled})}/>
    </div>
    <details className={styles.advanced}>
      <summary><SlidersHorizontal size={15}/>{t('Advanced settings')}</summary>
      <div className={base.stack}>
        <label className={base.check}><input type="checkbox" checked={editor.applicationAware}
          onChange={e=>change({applicationAware:e.target.checked})}/>{t('Application-aware snapshots')}</label>
        <label className={base.check}><input type="checkbox" checked={editor.copyTags}
          onChange={e=>change({copyTags:e.target.checked})}/>{t('Copy VM tags to snapshots')}</label>
        <label className={base.field}>{t('Retry attempts')}
          <input type="number" required min={0} max={10} value={editor.retryCount} onChange={e=>change({retryCount:e.target.value})}/>
        </label>
        <label className={base.field}>{t('Description (optional)')}
          <textarea rows={2} value={editor.description} maxLength={4096} onChange={e=>change({description:e.target.value})}/>
        </label>
      </div>
    </details>
  </>
}

export function usePlanSummary() {
  const {t,formatNumber}=useI18n()
  const {time,frequency}=useClock()
  const {duration}=useScheduleLabel()
  const {detail}=useChoiceDetail()
  return (editor:Editor,options:PolicyOptions):[string,string][]=>{
    const rows:[string,string][]=[]
    const {snapshots,backups}=editor
    if(editor.kind==='classic') {
      const when=(plan:Plan)=>[frequency(plan.interval),time(plan.hour)].join(' · ')
      rows.push([t('Run on'),(editor.weekdaysOnly?t('Weekdays'):t('Every day'))+' · '+(options.timeZone||'—')])
      if(snapshots.on) rows.push([t('Snapshot schedule'),when(snapshots)],[t('Snapshots to keep'),formatNumber(Number(snapshots.keep))])
      if(backups.on) rows.push([t('Backup schedule'),when(backups)],[t('Retention'),duration(Number(backups.keep),'day')],
        [t('Backup repository'),options.repositories.find(r=>r.id===editor.repositoryId)?.name||'—'])
    } else {
      const sla=options.slas.find(row=>row.id===editor.slaId)
      if(sla) rows.push([t('SLA template'),[sla.name,detail(sla)].filter(Boolean).join(' · ')])
      if(sla?.requiresStorage)rows.push([t('Storage profile'),options.storage.find(s=>s.id===editor.storageId&&(!sla.requiresArchive||s.hasArchive))?.name||'—'])
    }
    rows.push([t('Policy status'),editor.enabled?t('Enabled'):t('Disabled')],[t('Retry attempts'),formatNumber(Number(editor.retryCount))])
    if(editor.applicationAware)rows.push([t('Application-aware snapshots'),t('Enabled')])
    if(editor.copyTags)rows.push([t('Copy VM tags to snapshots'),t('Enabled')])
    return rows
  }
}
