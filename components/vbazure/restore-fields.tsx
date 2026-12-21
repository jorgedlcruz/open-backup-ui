'use client'
// Open Backup UI v1.6.0
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEffect, useState } from 'react'
import { AlertTriangle, Info, Loader2 } from 'lucide-react'
import { applicationRequest } from '@/lib/api/application-request'
import { destinations, needsAccount, type RestoreContext } from '@/lib/vbazure/recovery'
import { restoreModes, type AzureRestoreMode } from '@/lib/vbazure/restore-actions'
import type { AzureRestoreDraft, AzureRestoreOptions, RestoreChoice } from '@/lib/vbazure/restore-spec'
import { RestorePlacement, validVmSubnet } from './restore-placement'
import { Notice } from '@/components/investigation/shared'
import styles from './restore.module.css'

type Change = (changes:Partial<AzureRestoreDraft>)=>void
export function recoveryPost<T>(body:unknown,signal?:AbortSignal) {
  return applicationRequest<T>('/api/vbazure/restore',{method:'POST',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
}

function Choice({label,items,value,change}:{label:string;items?:RestoreChoice[];value?:string;change:(value:string)=>void}) {
  const { t } = useI18n()
  return <label className={styles.field}><span>{label}</span>
    <select value={value || ''} onChange={event=>change(event.target.value)} required>
      <option value="">{items?.length?t('Select…'):t('No eligible options')}</option>
      {items?.map(item=><option key={item.id} value={item.id}>{item.name || item.id}</option>)}
    </select></label>
}

export function defaultDraft(context:RestoreContext,operation:AzureRestoreDraft['operation'],selectedMode?:AzureRestoreMode):AzureRestoreDraft {
  const modes=restoreModes(operation,context.point)
  const mode=selectedMode || (modes.includes('new')?'new':modes[0])
  const {serviceAccounts,snapshot}=context.options
  const account=serviceAccounts.find(a=>a.id===snapshot?.serviceAccountId) || (serviceAccounts.length===1 ? serviceAccounts[0] : null)
  return {
    operation,mode,reason:'',
    ...(needsAccount(operation,mode) && account && {serviceAccountId:account.id}),
    ...(operation==='vm' && {startVmAfterRestore:false}),
    ...(operation==='retrieve' && {daysToKeep:1,priority:'Normal' as const}),
    ...(mode==='new' && ['vm','disks','sql'].includes(operation) && {name:context.object.name.slice(0,54)+'-restored'}),
    ...(['sql','postgres'].includes(operation) && {enableEntraIdAuthentication:true}),
  }
}

function OtherTarget({draft,options,change}:{draft:AzureRestoreDraft;options:AzureRestoreOptions;change:Change}) {
  const { t } = useI18n()
  const {operation,mode}=draft
  const database=operation==='postgres'||operation==='sql'
  return <>
    {mode==='new' && <Choice label={database?t('Target server'):operation==='cosmos'?t('Target Cosmos DB account'):t('Target file share')}
      value={draft.targetId} items={options.targets} change={targetId=>change({targetId})}/>}
    {operation==='cosmos' && !!options.accounts?.length && <label className={styles.field}>
      <span>{t('PostgreSQL account')}</span>
      <select value={draft.accountId ?? ''} onChange={e=>change({accountId:e.target.value || undefined})}>
        <option value="">{t('None')}</option>
        {options.accounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}
      </select>
    </label>}
    {database && <>
      {mode==='new' && (operation==='sql' || options.databases?.length===1) &&
        <label className={styles.field}><span>{t('Database name')}</span><input maxLength={255} required={operation==='sql'}
          value={draft.name || ''} placeholder={options.databases?.[0]} onChange={e=>change({name:e.target.value})}/></label>}
      {!!options.databases?.length && <p className={styles.muted}>{t('Databases')} · {options.databases.join(', ')}</p>}
      <label className={styles.check}><input type="checkbox" checked={!!draft.enableEntraIdAuthentication}
        onChange={e=>change({enableEntraIdAuthentication:e.target.checked,accountId:undefined})}/>{t('Use Microsoft Entra ID authentication')}</label>
      {!draft.enableEntraIdAuthentication && <Choice label={t('Database account')} value={draft.accountId}
        items={options.accounts} change={accountId=>change({accountId})}/>}
    </>}
  </>
}

function Disks({draft,options,change}:{draft:AzureRestoreDraft;options:AzureRestoreOptions;change:Change}) {
  const { t, formatNumber } = useI18n()
  const selected=draft.diskIds ?? []
  const disks=options.disks ?? []
  return <fieldset className={styles.disks}>
    <legend>{t('Disks to recover')} · {formatNumber(selected.length)} / {formatNumber(disks.length)}</legend>
    {!disks.length && <Notice>{t('No disks found. Choose another restore point.')}</Notice>}
    {disks.map(disk=><label key={disk.diskId} className={styles.check}>
      <input type="checkbox" checked={selected.includes(disk.diskId)}
        onChange={e=>change({diskIds:e.target.checked?[...selected,disk.diskId]:selected.filter(id=>id!==disk.diskId)})}/>
      <span>{disk.diskName} {disk.diskId===options.snapshot?.osDisk?.diskId && <small>{t('OS disk')}</small>}</span>
    </label>)}
  </fieldset>
}

export function Impact({draft,vmFiles}:{draft:AzureRestoreDraft;vmFiles?:boolean}) {
  const { t } = useI18n()
  const {operation,mode}=draft
  const writes=mode==='original' && !['retrieve','files'].includes(operation)
  const message=operation==='retrieve'?'Retrieval can take hours and incur Azure charges. The archive stays intact.'
    :vmFiles && mode==='download'?'Download a ZIP from the cart. This session cannot write to the VM.'
    :vmFiles?'Review your cart to download files or restore them to the original VM.'
    :operation==='files'?'Close the file recovery session when finished to release the worker.'
    :writes?operation==='vm'?'This can stop the VM, replace its disks and discard changes since the restore point.'
    :'Restoring in place can overwrite data and discard newer changes.'
    :'Check the destination and name. New resources may incur Azure charges.'
  return <div className={styles.impact} data-risk={writes}>{vmFiles ? <Info size={16}/> : <AlertTriangle size={16}/>}{t(message)}</div>
}

export function RestoreFields({context,draft,change,busy,ready,onOptions}:{context:RestoreContext;draft:AzureRestoreDraft;
  change:Change;busy:boolean;ready:(ready:boolean)=>void;onOptions?:(options:AzureRestoreOptions)=>void}) {
  const { t } = useI18n()
  const {operation,mode,serviceAccountId,subscriptionId,regionId,networkId}=draft
  const [options,setOptions]=useState(context.options)
  const [error,setError]=useState('')
  const [retry,setRetry]=useState(0)
  const [loading,setLoading]=useState(true)
  const accountRequired=needsAccount(operation,mode)
  const modes=restoreModes(operation,context.point)
  useEffect(()=>{onOptions?.(options)},[options,onOptions])
  const canReview=!loading && !error && validVmSubnet(draft,options)
  useEffect(()=>{ready(canReview)},[ready,canReview])
  useEffect(()=>{
    const controller=new AbortController()
    setError('')
    const needsMore=['sql','postgres','cosmos'].includes(operation) || (mode==='new' && !!serviceAccountId)
    if (!needsMore) {
      setLoading(false);setOptions(context.options)
      return
    }
    setLoading(true)
    recoveryPost<RestoreContext>({step:'options',object:context.object.id,point:context.point.id,
      selection:{operation,mode,serviceAccountId,subscriptionId,regionId,networkId}},controller.signal)
      .then(result=>{
        if (controller.signal.aborted) return
        if (result.source.id!==context.source.id) throw Error('The selected Azure appliance changed. Reopen this wizard.')
        setOptions(result.options)
      }).catch(e=>{if (!controller.signal.aborted) setError(e.message)})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false)})
    return ()=>controller.abort()
  },[context,operation,mode,serviceAccountId,subscriptionId,regionId,networkId,retry])

  function reset(next:AzureRestoreMode,account?:string) {
    const defaults=defaultDraft(context,operation,next)
    const cleared=Object.fromEntries(Object.keys(draft).map(key=>[key,undefined]))
    change({...cleared,...defaults,reason:draft.reason,diskIds:draft.diskIds,
      ...(needsAccount(operation,next) && {serviceAccountId:account ?? defaults.serviceAccountId})})
  }
  return <fieldset disabled={busy} className={styles.stack}>
    {modes.length>1 && <div className={styles.modes}>
      {modes.map(value=><button type="button" key={value} aria-pressed={mode===value}
        onClick={()=>{if(value!==mode) reset(value,serviceAccountId)}}>{t(destinations[value])}</button>)}
    </div>}
    <Impact draft={draft} vmFiles={operation==='files' && context.point.source==='virtualMachines'}/>
    {accountRequired && <Choice label={t('Azure service account')} items={context.options.serviceAccounts}
      value={serviceAccountId} change={value=>reset(mode,value)}/>}
    {accountRequired && !context.options.serviceAccounts.length && <Notice>{t('No service account has the required recovery role.')}</Notice>}
    {error && <Notice error>{azureMessage(t, error)} <button className="underline" type="button" onClick={()=>setRetry(n=>n+1)}>{t('Retry')}</button></Notice>}
    {operation==='retrieve' && <div className={styles.pair}>
      <label className={styles.field}><span>{t('Retrieval priority')}</span><select value={draft.priority}
        onChange={e=>change({priority:e.target.value as 'Normal'|'High'})}><option value="Normal">{t('Normal')}</option><option value="High">{t('High')}</option></select></label>
      <label className={styles.field}><span>{t('Days to keep online')}</span><input type="number" min={1} max={30} required
        value={draft.daysToKeep ?? ''} onChange={e=>change({daysToKeep:e.target.value?Number(e.target.value):undefined})}/></label>
    </div>}
    {operation==='disks' && <Disks draft={draft} options={context.options} change={change}/>}
    {loading && !['vm','disks','vnet'].includes(operation) && <div className={styles.loading} role="status">
      <Loader2 className="animate-spin" size={16}/>{t('Loading…')}</div>}
    {(!accountRequired || serviceAccountId) && !error && (['vm','disks','vnet'].includes(operation)
      ? mode==='new' && <RestorePlacement options={options} draft={draft} loading={loading} change={change}/>
      : operation!=='retrieve' && <OtherTarget draft={draft} change={change} options={options}/>)}
    {operation==='vm' && <label className={styles.check}><input type="checkbox" checked={!!draft.startVmAfterRestore}
      onChange={e=>change({startVmAfterRestore:e.target.checked})}/>{t('Power on after restore')}</label>}
    <label className={styles.field}><span>{t('Reason')}</span>
      <textarea placeholder={t('Reason for recovery')} rows={2} maxLength={2048} required
        value={draft.reason} onChange={e=>change({reason:e.target.value})}/>
    </label>
  </fieldset>
}
