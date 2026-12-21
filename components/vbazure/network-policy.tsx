'use client'
// Open Backup UI v1.6.0
import { useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Globe2, Pencil, ShieldCheck, X } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { DataLoading } from '@/components/ui/data-loading'
import { Notice, useEvidence } from '@/components/investigation/shared'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import type { NetworkDraft, NetworkPolicyData } from '@/lib/vbazure/network-policy'
import { AzureHeader } from './azure-header'
import { useScheduleLabel } from './use-schedule-label'
import { Picker } from './restore-placement'
import ops from '@/components/operations/operations.module.css'
import styles from './restore.module.css'

const path='/api/vbazure/network-policy'
const load=(signal:AbortSignal)=>applicationRequest<NetworkPolicyData>(path,{signal})

function PolicyEditor({data,saving,setSaving,saved,reload}:{
  data:NetworkPolicyData;saving:boolean;setSaving:(v:boolean)=>void;saved:()=>void;reload:()=>void
}){
  const {t,formatNumber}=useI18n()
  const {duration}=useScheduleLabel()
  const [draft,setDraft]=useState(data.draft)
  const [mode,setMode]=useState<'details'|'edit'|'review'>('details')
  const [account,setAccount]=useState('')
  const [problem,setProblem]=useState('')
  const [blocked,setBlocked]=useState(false)
  const editing=mode==='edit',review=mode==='review'
  const change=(values:Partial<NetworkDraft>)=>{setDraft(prev=>({...prev,...values}));setProblem('')}
  const subscriptions=new Map([...data.assigned,...data.available].map(s=>[s.accountId+'/'+s.subscriptionId,s]))
  const selected=draft.manual.flatMap(entry=>subscriptions.get(entry.accountId+'/'+entry.subscriptionId)??[])
  const accounts=Array.from(new Map(data.available.map(s=>[s.accountId,{id:s.accountId,name:s.accountName}])).values())
  const active=account || (accounts.length===1?accounts[0].id:'')
  const selectedIds=new Set(draft.manual.map(m=>m.subscriptionId))
  const candidates=data.available.filter(s=>s.accountId===active && !selectedIds.has(s.subscriptionId))
  const repositories=[...data.repositories]
  if(draft.repository && !repositories.some(r=>r.id===draft.repository))repositories.push({id:draft.repository,name:draft.repository})
  const min=draft.unit==='Minutes'?5:1, max=draft.unit==='Minutes'?60:24
  const limit={Days:365,Weeks:52,Months:12}[draft.period]
  const noScope=draft.enabled && !draft.auto && !draft.manual.length
  const dirty=JSON.stringify(draft)!==JSON.stringify(data.draft)
  const validInterval=Number.isInteger(draft.every) && draft.every>=min && draft.every<=max
  const validRetention=Number.isInteger(draft.keep) && draft.keep>=1 && draft.keep<=limit
  const valid=dirty && !noScope && validInterval && validRetention
  const scope=(entries:typeof selected,removable=false)=><ul className="grid gap-2">{entries.map(row=>
    <li key={row.accountId+row.subscriptionId} className="flex items-center justify-between gap-3 border-b pb-2">
      <div className="min-w-0 break-words"><strong>{row.name}</strong> · {row.accountName}<small className={styles.muted}>{row.subscriptionId}</small></div>
      {removable && <Button size="icon" variant="ghost" aria-label={t('Remove {name}',{name:row.name})}
        onClick={()=>change({manual:draft.manual.filter(s=>s.subscriptionId!==row.subscriptionId)})}><X/></Button>}
    </li>)}</ul>
  const summary=(p:NetworkDraft)=>[
    [t('Status'),p.enabled?t('Enabled'):t('Disabled')],
    [t('Automatic discovery'),p.auto?t('Enabled'):t('Disabled')],
    [t('Backup interval'),duration(p.every,p.unit)],
    [t('Retention'),duration(p.keep,p.period)],
    [t('Backup repository'),repositories.find(r=>r.id===p.repository)?.name||p.repository||t('None')],
  ]
  const before=summary(data.draft)
  const removed=data.assigned.filter(row=>!selected.some(r=>r.accountId===row.accountId && r.subscriptionId===row.subscriptionId))
  async function save(){
    if(!review || saving || blocked || !valid)return
    setSaving(true)
    try {
      await applicationRequest(path,{method:'PUT',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({source:data.source,revision:data.revision,draft,reviewed:true})})
      saved()
    } catch(error) {
      const unconfirmed=!(error instanceof ApplicationRequestError)||error.uncertain||error.kind==='network'
      setBlocked(Boolean(unconfirmed || error instanceof ApplicationRequestError && error.status===409))
      setProblem(unconfirmed?'The update could not be confirmed. Refresh to check the network policy.':error.message)
    } finally {setSaving(false)}
  }
  return <section className={ops.panel}>
    <div className={styles.sectionTitle}>
      <div><h2>{review?t('Review'):t('Virtual network configuration')}</h2>
        <p>{t('Protect network configuration across Azure subscriptions.')}</p></div>
      {mode==='details'?<Button size="sm" variant="outline" onClick={()=>setMode('edit')}><Pencil/>{t('Edit policy')}</Button>:<Globe2/>}
    </div>
    <div className={styles.content}>
      {editing ? <>
        <label className={styles.check}><input type="checkbox" checked={draft.enabled} onChange={e=>change({enabled:e.target.checked})}/>{t('Enable policy')}</label>
        <label className={styles.check}><input type="checkbox" checked={draft.auto} onChange={e=>change({auto:e.target.checked})}/>
          {t('Include subscriptions from VM, SQL and file share policies')}</label>
        {!data.complete && <Notice>{t('Some accounts or repositories could not be listed.')}</Notice>}
        <div className={styles.pair}>
          <Picker label={t('Azure service account')} choices={accounts} selected={active} loading={false} onChange={setAccount}/>
          <Picker label={t('Add subscription')} loading={false}
            choices={candidates.map(s=>({id:s.subscriptionId,name:s.name,resourceGroupName:s.subscriptionId}))}
            onChange={subscriptionId=>change({manual:[...draft.manual,{accountId:active,subscriptionId}]})}/>
        </div>
        {noScope && <Notice>{t('Select a subscription or turn on automatic discovery.')}</Notice>}
        {selected.length>0 && scope(selected,true)}
        <div className={styles.pair}>
          <div className={styles.pair}>
            <label className={styles.field}><span>{t('Backup interval')} · {formatNumber(min)}–{formatNumber(max)}</span>
              <input type="number" min={min} max={max} value={draft.every||''} aria-invalid={!validInterval}
              onChange={e=>change({every:Number(e.target.value)})}/></label>
            <label className={styles.field}>{t('Unit')}<select aria-label={t('Backup interval')+' · '+t('Unit')} value={draft.unit}
              onChange={e=>change({unit:e.target.value as NetworkDraft['unit']})}>
              <option value="Minutes">{t('Minutes')}</option><option value="Hours">{t('Hours')}</option>
            </select></label>
          </div>
          <div className={styles.pair}>
            <label className={styles.field}><span>{t('Retention')} · {formatNumber(1)}–{formatNumber(limit)}</span>
              <input type="number" min="1" max={limit} value={draft.keep||''} aria-invalid={!validRetention}
              onChange={e=>change({keep:Number(e.target.value)})}/></label>
            <label className={styles.field}>{t('Unit')}<select aria-label={t('Retention')+' · '+t('Unit')} value={draft.period}
              onChange={e=>change({period:e.target.value as NetworkDraft['period']})}>
              <option value="Days">{t('Days')}</option><option value="Weeks">{t('Weeks')}</option><option value="Months">{t('Months')}</option>
            </select></label>
          </div>
        </div>
        <div className={styles.pair}>
          <Picker label={t('Backup repository')} loading={false} choices={repositories} selected={draft.repository}
            optional onChange={repository=>change({repository})}/>
          <p className={styles.muted}>{t('Retention applies to the configuration database. Choose a repository to keep an additional copy.')}</p>
        </div>
      </> : <>
        <dl className={styles.review}>{summary(draft).map(([label,value],i)=>
          <div key={label}><dt>{label}</dt><dd>{review && before[i][1]!==value && <span className="text-muted-foreground">{before[i][1]} → </span>}{value}</dd></div>)}</dl>
        {selected.length>0 && <><h3>{t('Selected subscriptions')}</h3>{scope(selected)}</>}
        {review && removed.length>0 && <><h3 className={styles.impact} data-risk>{t('Subscriptions to remove from manual selection')}</h3>{scope(removed)}</>}
        {review && draft.auto && <p className={styles.impact}>{t('Include subscriptions from VM, SQL and file share policies')}</p>}
      </>}
      {draft.auto && data.discovered.length>0 && <><h3>{t('Automatic discovery')}</h3>{scope(data.discovered)}</>}
      {problem && <div role="alert" className={ops.notice}>{azureMessage(t,problem)}</div>}
      {blocked ? <div className={styles.buttons}><Button onClick={reload}>{t('Refresh')}</Button></div>
      : mode!=='details' && <div className={styles.buttons}>
        <Button variant="outline" disabled={saving} onClick={()=>{
          if(editing)setDraft(data.draft)
          setProblem('');setMode(editing?'details':'edit')
        }}><ArrowLeft/>{editing?t('Cancel'):t('Back')}</Button>
        {editing?<Button disabled={!valid} onClick={()=>setMode('review')}>{t('Review')}<ArrowRight/></Button>
          :<Button disabled={saving} onClick={save}><ShieldCheck/>{saving?t('Saving…'):t('Save changes')}</Button>}
      </div>}
    </div>
  </section>
}

export function NetworkPolicy(){
  const {t}=useI18n()
  const [revision,refresh]=useState(0)
  const [saving,setSaving]=useState(false)
  const [saved,setSaved]=useState(false)
  const {data,loading,error}=useEvidence(load,revision)
  const reload=()=>{setSaved(false);refresh(n=>n+1)}
  return <main className={ops.console}>
    <AzureHeader view="network" sourceName={data?.sourceName} asOf={data?.asOf} refreshing={loading||saving}
      onRefresh={reload}/>
    {saved && <div className={styles.impact} role="status"><Check size={16}/>{t('Network policy saved.')}</div>}
    {error?<Notice error>{azureMessage(t,error)}</Notice>:loading||!data?<DataLoading status={t('Loading…')}/>:
      <PolicyEditor data={data} saving={saving} setSaving={setSaving} saved={()=>{setSaved(true);refresh(n=>n+1)}} reload={reload}/>}
  </main>
}
