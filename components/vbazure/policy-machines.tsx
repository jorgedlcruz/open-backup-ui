'use client'
// Open Backup UI v1.6.0
import { useEffect, useState } from 'react'
import { Loader2, Monitor, RefreshCw, ShieldCheck } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Pager, SearchBox } from '@/components/investigation/shared'
import { Button } from '@/components/ui/button'
import { applicationRequest } from '@/lib/api/application-request'
import type { PolicyOptions, PolicyVm, PolicyVmPage } from '@/lib/vbazure/policy-create'
import { selectVms, type Editor } from '@/lib/vbazure/policy-editor'
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import { Picker } from './restore-placement'
import builder from '@/components/job-builder/builder.module.css'
import base from './restore.module.css'
import styles from './policy-wizard.module.css'

const size=10

export function PolicyMachines({options,editor,change}:{
  options:PolicyOptions; editor:Editor; change:(values:Partial<Editor>)=>void
}) {
  const {t,formatNumber}=useI18n()
  const [query,setQuery]=useState('')
  const [region,setRegion]=useState('')
  const [page,setPage]=useState(0)
  const [refresh,setRefresh]=useState(0)
  const [loaded,setLoaded]=useState<{key:string; data?:PolicyVmPage; error?:string}>()
  const {accountId,kind,machines}=editor
  const key=new URLSearchParams({source:options.source.id,account:accountId,kind,
    q:query.trim(),region,offset:String(page*size),limit:String(size)}).toString()

  useEffect(()=>{
    if (!accountId) return
    const controller=new AbortController()
    const timer=setTimeout(()=>{
      applicationRequest<PolicyVmPage>('/api/vbazure/policy-create?'+key+(refresh?'&refresh=1':''),
        {signal:controller.signal}).then(data=>{
          if (controller.signal.aborted) return
          if (data.total<=page*size && page) setPage(0)
          else setLoaded({key,data})
        }).catch(error=>{if (!controller.signal.aborted) setLoaded({key,error:error.message})})
    },220)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[accountId,key,page,refresh])

  const result=loaded?.key===key ? loaded : undefined
  const data=result?.data
  const available=data?.items.filter(vm=>!vm.disabledReason) ?? []
  const chosen=new Set(machines.map(vm=>vm.id))
  const all=available.length>0 && available.every(vm=>chosen.has(vm.id))
  const select=(items:PolicyVm[],include:boolean)=>change({machines:selectVms(machines,items,include)})
  return <>
    <div className={base.pair+' '+styles.identity}>
      <label className={builder.field}><span>{t('Policy name')}</span>
        <input value={editor.name} maxLength={255} required onChange={event=>change({name:event.target.value})}/>
      </label>
      <Picker label={t('Azure service account')} choices={options.accounts} selected={accountId}
        loading={false} onChange={id=>{setPage(0);setRegion('');setQuery('');change({accountId:id,machines:[]})}}/>
    </div>
    {!accountId ? <p className={base.impact}>{t('Select an Azure service account with VM backup permissions.')}</p> :
      <div className={styles.inventory}>
        <div className={styles.tools}>
          <SearchBox label={t('Search VMs, resource groups, subscriptions or regions')} value={query}
            onChange={value=>{setPage(0);setQuery(value.slice(0,512));setRefresh(0)}}/>
          <Picker label={t('Region')} choices={[{id:'*',name:t('All regions')},...options.regions]} selected={region||'*'}
            loading={false} onChange={id=>{setPage(0);setRegion(id==='*'?'':id);setRefresh(0)}}/>
          <Button type="button" variant="outline" size="icon" aria-label={t('Refresh')} disabled={!result}
            onClick={()=>{setLoaded(undefined);setRefresh(value=>value+1)}}><RefreshCw size={14}/></Button>
        </div>
        <div aria-live="polite">
          {!result && <div className={styles.empty}><Loader2 size={16} className="animate-spin"/>{t('Loading virtual machines…')}</div>}
          {result?.error && <div role="alert" className={base.impact} data-risk>{azureMessage(t,result.error)}</div>}
          {data && !data.items.length && <div className={styles.empty}>
            {query||region ? t('No machines match your search.') : t('No VMs found for this account.')}
            {(query||region) && <Button type="button" variant="link" onClick={()=>{setQuery('');setRegion('');setPage(0)}}>{t('Clear all')}</Button>}
          </div>}
        </div>
        {!!data?.items.length && <>
          <div className={styles.tableScroll}>
            <table className={styles.machines} aria-label={t('Azure VMs')}>
              <thead><tr>
                <th><input type="checkbox" aria-label={t('Select all on this page')} checked={all}
                  ref={element=>{if(element) element.indeterminate=!all && available.some(vm=>chosen.has(vm.id))}}
                  disabled={!available.length || (!all && new Set([...chosen,...available.map(row=>row.id)]).size>500)}
                  onChange={event=>select(available,event.target.checked)}/></th>
                <th>{t('Virtual machines')}</th><th>{t('Resource group')}</th><th>{t('Region')}</th>
              </tr></thead>
              <tbody>{data.items.map(vm=>{
                const selected=chosen.has(vm.id)
                const reason=vm.disabledReason ? t(vm.disabledReason) : !selected && chosen.size>=500 ? t('Select up to 500 virtual machines.') : ''
                return <tr key={vm.id} data-current={selected} data-blocked={!!reason}
                  onClick={event=>{if(!reason && !(event.target instanceof HTMLInputElement)) select([vm],!selected)}}>
                  <td><input type="checkbox" checked={selected} disabled={!!reason} aria-label={vm.name}
                    onChange={event=>select([vm],event.target.checked)}/></td>
                  <td><span className={styles.machine}><Monitor size={15}/><strong>{vm.name}</strong>
                    {vm.protected && <ShieldCheck size={14} aria-label={t('Protected')}/>}</span>
                    <small>{[vm.os,vm.sizeGB ? formatNumber(vm.sizeGB,{style:'unit',unit:'gigabyte'}) : ''].filter(Boolean).join(' · ')}</small>
                    {reason && <small className={styles.reason}>{reason}</small>}
                  </td>
                  <td>{vm.resourceGroup || '—'}<small>{vm.subscription}</small></td><td>{vm.region}</td>
                </tr>
              })}</tbody>
            </table>
          </div>
          <Pager label={t('Virtual machines')} count={data.total} size={size} page={page} onChange={setPage}/>
        </>}
      </div>}
  </>
}
