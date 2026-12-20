'use client'
// Open Backup UI v1.6.0
import { useCallback, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, CheckCircle2, Cloud, KeyRound, ShieldCheck, Wallet } from 'lucide-react'
import { Notice, useEvidence } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { Button } from '@/components/ui/button'
import { applicationRequest } from '@/lib/api/application-request'
import type { AccessInfo } from '@/lib/vbazure/azure-access'
import ops from '@/components/operations/operations.module.css'
import styles from './azure-access.module.css'

const endpoint='/api/vbazure/azure-access'
type Check={removed?:boolean;vm:boolean;network:boolean;costs:number;hasRows:boolean}
const parseGroups=(value:string)=>value.split(',').map(group=>group.trim()).filter(Boolean)

export function AzureAccess() {
  const [revision,setRevision]=useState(0)
  const [notice,setNotice]=useState('')
  const load=useCallback((signal:AbortSignal)=>applicationRequest<AccessInfo>(endpoint,{signal}),[])
  const {data,error,loading}=useEvidence(load,revision)
  return <main className={ops.console+' '+styles.page}>
    <header className={ops.header}>
      <div><Link href="/settings/data-sources" className={styles.back}><ArrowLeft size={14}/>Data Sources</Link>
        <h1>Azure access</h1><p>Connect Microsoft Azure to check VM power, IP addresses and month-to-date costs.</p>
      </div>
      <Button variant="outline" asChild><Link href="/vbazure/cost-atlas">Cost Atlas</Link></Button>
    </header>
    {notice && <p role="status" className={styles.message}><CheckCircle2 size={17}/>{notice}</p>}
    {error ? <Notice error>{error}</Notice> : loading || !data ? <DataLoading status="Reading Azure accounts…"/> :
      <AccessForm key={data.source.id+revision} info={data} completed={message=>{setNotice(message);setRevision(n=>n+1)}}/>}
  </main>
}

function AccessForm({info,completed}:{info:AccessInfo;completed:(message:string)=>void}) {
  const {accounts,subscriptions,connection}=info
  const [account,setAccount]=useState(connection ? connection.accountId || '' : accounts[0]?.accountId || '')
  const app=accounts.find(a=>a.accountId===account)
  const [tenant,setTenant]=useState(connection?.tenantId || subscriptions[0]?.tenantId || '')
  const [application,setApplication]=useState(connection?.clientId || '')
  const [selected,setSelected]=useState<Record<string,string>>(()=>Object.fromEntries(
    connection?.scopes.map(s=>[s.subscriptionId,s.groups.join(', ')]) || []))
  const [costs,setCosts]=useState(connection?.costs ?? true)
  const [confirmed,setConfirmed]=useState(connection?.confirmed ?? false)
  const [busy,setBusy]=useState('')
  const [error,setError]=useState('')
  const secret=useRef<HTMLInputElement>(null)
  const tenantId=app?.tenantId || tenant
  const clientId=app?.clientId || application.trim()
  const eligible=subscriptions.filter(s=>s.tenantId===tenantId && (!app || app.subscriptionIds.includes(s.id)))
  const scopes=eligible.filter(s=>s.id in selected).map(s=>({subscriptionId:s.id,groups:costs?parseGroups(selected[s.id]):[]}))
  const canCompare=costs && !!scopes.length && scopes.every(s=>s.groups.length>0)
  function resetScope(){setSelected({});setConfirmed(false);setError('');if(secret.current)secret.current.value=''}
  async function submit(action:'save'|'check'|'remove') {
    setBusy(action);setError('')
    try {
      const reader=action==='save'?{tenantId,clientId,accountId:app?.accountId,secret:secret.current?.value,
        scopes,costs,confirmed:canCompare && confirmed}:undefined
      const result=await applicationRequest<Check>(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,source:info.source.id,reader})})
      if (result.removed) {completed('Saved Azure access removed. Your Veeam connection and forecast history are unchanged.');return}
      const checks=[action==='save'?'Connection saved.':'Saved connection checked.',
        result.vm ? 'VM power verified.' : 'VM power could not be verified.',
        result.network ? 'Network access verified.' : 'Network access could not be verified.',
        result.costs ? result.hasRows ? 'Cost data available.' : 'Cost access verified. No charges returned yet.' : '']
      completed(checks.join(' '))
    } catch(e) {setError(e instanceof Error?e.message:'Unable to check Azure access.')}
    finally {setBusy('');if(secret.current)secret.current.value=''}
  }
  return <div className={styles.layout}>
    <form className={ops.panel} onSubmit={e=>{e.preventDefault();void submit('save')}} autoComplete="off">
      <fieldset disabled={!!busy}>
        <section>
          <h2><KeyRound size={17}/>Application</h2>
          <label>Microsoft Entra application
            <select value={account} onChange={e=>{setAccount(e.target.value);setApplication('');resetScope()}}>
              {accounts.map(a=><option key={a.accountId} value={a.accountId}>{a.name} · Veeam service account</option>)}
              <option value="">Separate read-only application</option>
            </select>
          </label>
          {app ? <dl><dt>Tenant ID</dt><dd>{tenantId}</dd><dt>Client ID</dt><dd>{clientId}</dd></dl> :
            <div className={styles.fields}>
              <label>Tenant ID<select value={tenant} onChange={e=>{setTenant(e.target.value);resetScope()}}>
                {[...new Set(subscriptions.map(s=>s.tenantId))].map(id=><option key={id}>{id}</option>)}
              </select></label>
              <label>Application (client) ID<input required value={application} onChange={e=>setApplication(e.target.value)}/></label>
            </div>}
          <label>Client secret value
            <input type="password" ref={secret} required autoComplete="new-password" disabled={!info.secure}
              placeholder={connection?'Enter the secret again to save changes':'Enter a secret for this application'}/>
          </label>
          <p>Veeam shares the application IDs only. A new secret for the same app inherits all its permissions. Choose a dedicated reader if the Veeam app has write access.</p>
          {!info.secure && <Notice>Open this page over HTTPS or on localhost on the server to enter a secret.</Notice>}
        </section>
        <section>
          <h2><Wallet size={17}/>Subscriptions and spending</h2>
          <label className={styles.tick}><input type="checkbox" checked={costs} onChange={e=>{setCosts(e.target.checked);setConfirmed(false)}}/>Read actual costs in Cost Atlas</label>
          {costs && <p>Leave resource groups blank to show all charges in a subscription. To compare against backup forecasts, enter only dedicated backup resource groups.</p>}
          {!eligible.length && <Notice>No active public Azure subscriptions were found for this application.</Notice>}
          {eligible.map(s=><div key={s.id} className={styles.scope}>
            <label className={styles.tick}><input type="checkbox" checked={s.id in selected} onChange={e=>{
              const next={...selected}
              if(e.target.checked)next[s.id]=''
              else delete next[s.id]
              setSelected(next);setConfirmed(false)
            }}/><span>{s.name}<small>{s.id}</small></span></label>
            {costs && s.id in selected && <label>Backup resource groups (optional)
              <input value={selected[s.id]} placeholder="Comma-separated names" onChange={e=>{
                setSelected({...selected,[s.id]:e.target.value});setConfirmed(false)
              }}/></label>}
          </div>)}
          {canCompare && <label className={styles.tick}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
            These groups cover all and only the backup costs in this appliance’s forecast. Show variance.</label>}
        </section>
        {error && <Notice error>{error}</Notice>}
        <footer><span>{scopes.length} selected</span>
          <Button type="submit" disabled={!scopes.length || !info.secure || !clientId || (!!account && !app)}><ShieldCheck size={15}/>{busy==='save'?'Checking…':'Test and save'}</Button>
        </footer>
      </fieldset>
    </form>
    <aside className={ops.panel}>
      <section><h2><Cloud size={17}/>{info.source.name}</h2>
        <strong>{connection?.environment?'VM access from server environment':connection?'Azure access configured':'Azure access optional'}</strong>
        <p>{connection && !connection.environment ? 'Saved access applies to this appliance and account. Enter a secret only when changing settings.' :
          'Forecasts, recovery history and readiness work with the appliance connection alone.'}</p>
        {connection && !connection.environment && <>
          <Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={()=>void submit('check')}>{busy==='check'?'Checking…':'Test saved access'}</Button>
          <details><summary>Disconnect Azure access</summary>
            <p>This removes the saved credential from Open Backup UI. It leaves the Entra application and Veeam account intact.</p>
            <Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={()=>void submit('remove')}>Remove saved access</Button>
          </details>
        </>}
      </section>
      <section><h2>Azure permissions</h2>
          <p><b>Reader</b> on the VMs, network interfaces and public IP resources to inspect. The check samples one VM.</p>
        <p><b>Cost Management Reader</b> on each selected subscription for billing. Resource groups filter charges within those subscriptions.</p>
        <p>Only sign-in and read operations are used. Open Backup UI encrypts the saved credential on this server.</p>
      </section>
    </aside>
  </div>
}
