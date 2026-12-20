'use client'
// Open Backup UI v1.6.0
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
  return <label className={styles.field}><span>{label}</span>
    <select value={value || ''} onChange={event=>change(event.target.value)} required>
      <option value="">{items?.length?'Select an option':'No eligible options'}</option>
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
  const {operation,mode}=draft
  const database=operation==='postgres'||operation==='sql'
  return <>
    {mode==='new' && <Choice label={database?'Target server':operation==='cosmos'?'Target Cosmos DB account':'Target file share'}
      value={draft.targetId} items={options.targets} change={targetId=>change({targetId})}/>}
    {operation==='cosmos' && !!options.accounts?.length && <label className={styles.field}>
      <span>Database account for PostgreSQL</span>
      <select value={draft.accountId ?? ''} onChange={e=>change({accountId:e.target.value || undefined})}>
        <option value="">None</option>
        {options.accounts.map(account=><option key={account.id} value={account.id}>{account.name}</option>)}
      </select>
    </label>}
    {database && <>
      {mode==='new' && (operation==='sql' || options.databases?.length===1) &&
        <label className={styles.field}><span>Database name</span><input maxLength={255} required={operation==='sql'}
          value={draft.name || ''} placeholder={options.databases?.[0]} onChange={e=>change({name:e.target.value})}/></label>}
      {!!options.databases?.length && <p className={styles.muted}>Databases included · {options.databases.join(', ')}</p>}
      <label className={styles.check}><input type="checkbox" checked={!!draft.enableEntraIdAuthentication}
        onChange={e=>change({enableEntraIdAuthentication:e.target.checked,accountId:undefined})}/>Use Microsoft Entra ID authentication</label>
      {!draft.enableEntraIdAuthentication && <Choice label="Database account" value={draft.accountId}
        items={options.accounts} change={accountId=>change({accountId})}/>}
    </>}
  </>
}

function Disks({draft,options,change}:{draft:AzureRestoreDraft;options:AzureRestoreOptions;change:Change}) {
  const selected=draft.diskIds ?? []
  const disks=options.disks ?? []
  return <fieldset className={styles.disks}>
    <legend>Disks to recover · {selected.length} of {disks.length}</legend>
    {!disks.length && <Notice>No disks were returned for this point. Choose a different restore point.</Notice>}
    {disks.map(disk=><label key={disk.diskId} className={styles.check}>
      <input type="checkbox" checked={selected.includes(disk.diskId)}
        onChange={e=>change({diskIds:e.target.checked?[...selected,disk.diskId]:selected.filter(id=>id!==disk.diskId)})}/>
      <span>{disk.diskName} {disk.diskId===options.snapshot?.osDisk?.diskId && <small>OS disk</small>}</span>
    </label>)}
  </fieldset>
}

export function Impact({draft,vmFiles}:{draft:AzureRestoreDraft;vmFiles?:boolean}) {
  const {operation,mode}=draft
  const writes=mode==='original' && !['retrieve','files'].includes(operation)
  const message=operation==='retrieve'?'Retrieval may incur Azure charges and can take several hours. The original archive stays in place.'
    :vmFiles && mode==='download'?'Browse files in Open Backup UI and download a ZIP from the recovery cart. This session cannot write to the VM.'
    :vmFiles?'Browse and download files in Open Backup UI. You can also use the selected service account to restore files to the original VM after reviewing your cart.'
    :operation==='files'?'Starts a temporary file recovery session. No files are copied at startup. Close the session when finished to release the worker.'
    :writes?operation==='vm'?'Restoring in place can stop the original VM and replace its current disks. Changes since the selected point can be lost.'
    :'Restoring to the original location can overwrite current data. Changes since this point can be lost.'
    :'This restore creates resources at the selected destination and may incur Azure charges. Verify the target and name.'
  return <div className={styles.impact} data-risk={writes}>{vmFiles ? <Info size={16}/> : <AlertTriangle size={16}/>}{message}</div>
}

export function RestoreFields({context,draft,change,busy,ready,onOptions}:{context:RestoreContext;draft:AzureRestoreDraft;
  change:Change;busy:boolean;ready:(ready:boolean)=>void;onOptions?:(options:AzureRestoreOptions)=>void}) {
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
        onClick={()=>{if(value!==mode) reset(value,serviceAccountId)}}>{destinations[value]}</button>)}
    </div>}
    <Impact draft={draft} vmFiles={operation==='files' && context.point.source==='virtualMachines'}/>
    {accountRequired && <Choice label="Azure service account" items={context.options.serviceAccounts}
      value={serviceAccountId} change={value=>reset(mode,value)}/>}
    {accountRequired && !context.options.serviceAccounts.length && <Notice>No service account has the required recovery role for this workload.</Notice>}
    {error && <Notice error>{error} <button className="underline" type="button" onClick={()=>setRetry(n=>n+1)}>Try again</button></Notice>}
    {operation==='retrieve' && <div className={styles.pair}>
      <label className={styles.field}><span>Retrieval priority</span><select value={draft.priority}
        onChange={e=>change({priority:e.target.value as 'Normal'|'High'})}><option>Normal</option><option>High</option></select></label>
      <label className={styles.field}><span>Days to keep online</span><input type="number" min={1} max={30} required
        value={draft.daysToKeep ?? ''} onChange={e=>change({daysToKeep:e.target.value?Number(e.target.value):undefined})}/></label>
    </div>}
    {operation==='disks' && <Disks draft={draft} options={context.options} change={change}/>}
    {loading && !['vm','disks','vnet'].includes(operation) && <div className={styles.loading} role="status">
      <Loader2 className="animate-spin" size={16}/>Reading available destinations…</div>}
    {(!accountRequired || serviceAccountId) && !error && (['vm','disks','vnet'].includes(operation)
      ? mode==='new' && <RestorePlacement options={options} draft={draft} loading={loading} change={change}/>
      : operation!=='retrieve' && <OtherTarget draft={draft} change={change} options={options}/>)}
    {operation==='vm' && <label className={styles.check}><input type="checkbox" checked={!!draft.startVmAfterRestore}
      onChange={e=>change({startVmAfterRestore:e.target.checked})}/>Power on the VM after recovery</label>}
    <label className={styles.field}><span>Reason</span>
      <textarea placeholder="Describe why this recovery is needed" rows={2} maxLength={2048} required
        value={draft.reason} onChange={e=>change({reason:e.target.value})}/>
    </label>
  </fieldset>
}
