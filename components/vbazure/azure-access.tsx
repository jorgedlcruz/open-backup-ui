'use client'
// Open Backup UI v1.6.0
import { useCallback, useRef, useState } from 'react'
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
import { ArrowLeft, ArrowUpRight, Check, CheckCircle2, Cloud, Copy, KeyRound, ShieldCheck, Terminal, Wallet } from 'lucide-react'
import { Notice, useEvidence } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { Button } from '@/components/ui/button'
import { applicationRequest } from '@/lib/api/application-request'
import { azureReaderCommand, maxAzureSubscriptions, type AccessInfo } from '@/lib/vbazure/azure-access'
import ops from '@/components/operations/operations.module.css'
import styles from './azure-access.module.css'

const endpoint='/api/vbazure/azure-access'
type Check={removed?:boolean;vm:boolean;network:boolean;costs:number;hasRows:boolean}
const parseGroups=(value:string)=>value.split(',').map(group=>group.trim()).filter(Boolean)

function accessError(message:string,t:(key:string)=>string) {
  switch (message) {
    case 'Microsoft Entra rejected the application sign-in. Check its tenant, ID and secret.':
    case 'Microsoft Entra did not return an access token.':
      return t('Check the tenant ID, client ID and secret.')
    case 'Check the application, secret and selected subscriptions. Enter unique resource group names.':
      return t('Check the application, secret, subscriptions and duplicate group names.')
    case 'Use HTTPS or localhost to submit the client secret.':
      return t('Enter the secret over HTTPS or on localhost on the server.')
    case 'Sign-in succeeded but VM access could not be verified. Check Reader permissions and the VM inventory.':
      return t('Signed in. Check Reader access and the VM inventory.')
    case 'Azure denied billing access. Check Cost Management Reader and billing visibility.':
      return t('Check billing visibility and Reader or Cost Management Reader access.')
    case 'Azure is limiting cost requests. Try again later.':
    case 'Azure could not return the selected cost data.':
      return t('Azure cost data is unavailable. Try again later.')
    case 'Could not read the saved Azure connection. Check the server encryption key.':
    case 'Set a private server encryption key before saving Azure access.':
      return t('Check the server encryption key for Azure access.')
    case 'Select an active subscription associated with this account.':
    case 'Invalid appliance selection.':
    case 'This Veeam application has changed. Reload Azure access.':
    case 'Reload the selected appliance before making changes.':
    case 'The Azure connection changed during the check.':
    case 'The Azure appliance connection changed. Refresh this view.':
      return t('Reload Azure access and select an active subscription.')
    case 'Reconnect the Azure appliance in Data sources.':
    case 'Connect a Veeam Backup for Microsoft Azure appliance in Data sources.':
    case 'Reconnect the Azure appliance to renew its session.':
      return t('Connect the Azure appliance in Data Sources.')
    case 'Configure Azure access first.':
    case 'Could not verify Azure access. Check permissions, subscription and network connectivity.':
    case 'Open Settings on this server to manage Azure access.':
    case 'Send a JSON request.':
    case 'Unable to check Azure access.':
      return t('Check Azure permissions, subscription and connectivity.')
    default: return message
  }
}

export function AzureAccess({separate=false}:{separate?:boolean}) {
  const {t}=useI18n()
  const [revision,setRevision]=useState(0)
  const [notice,setNotice]=useState<Check & {saved:boolean}>()
  const load=useCallback((signal:AbortSignal)=>applicationRequest<AccessInfo>(endpoint,{signal}),[])
  const {data,error,loading}=useEvidence(load,revision)
  return <main className={ops.console+' '+styles.page}>
    <header className={ops.header}>
      <div><Link href="/settings/data-sources" className={styles.back}><ArrowLeft size={14}/>{t('Data Sources')}</Link>
        <h1>{t('Azure access')}</h1><p>{t('Check VM power, IP addresses and spending this month.')}</p>
      </div>
      <Button variant="outline" asChild><Link href="/vbazure/cost-atlas">{t('Cost Atlas')}</Link></Button>
    </header>
    {notice && <p role="status" className={styles.message}><CheckCircle2 size={17}/>{notice.removed ? t('Azure access removed. Veeam and forecast history are unchanged.') : [
      notice.saved ? t('Saved') : t('Saved connection checked.'),
      notice.vm ? t('VM power verified.') : t('VM power could not be verified.'),
      notice.network ? t('Network access verified.') : t('Network access could not be verified.'),
      notice.costs ? notice.hasRows ? t('Cost data available.') : t('Billing access verified. No charges reported yet.') : '',
    ].filter(Boolean).join(' ')}</p>}
    {error ? <Notice error>{accessError(error,t)}</Notice> : loading || !data ? <DataLoading status={t('Reading Azure accounts…')}/> :
      <AccessForm key={data.source.id+revision} info={data} separate={separate && revision===0}
        completed={message=>{setNotice(message);setRevision(n=>n+1)}}/>}
  </main>
}

function CloudShell({command,selected}:{command:string;selected:number}) {
  const {t}=useI18n()
  const script=useRef<HTMLTextAreaElement>(null)
  const [feedback,setFeedback]=useState<'copied'|'manual'>()
  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setFeedback('copied')
    } catch {
      // The Clipboard API is unavailable over LAN HTTP. Keep the whole script
      // selected for manual copying if the browser also blocks legacy copy.
      const field=script.current
      if (!field) return
      field.focus()
      field.select()
      try { if (document.execCommand('copy')) { setFeedback('copied'); return } } catch {}
      setFeedback('manual')
    }
  }
  return <section>
    <div className={styles.heading}>
      <h2><Terminal size={17}/>{t('Run in Azure Cloud Shell')}</h2>
      <Button variant="outline" size="sm" asChild>
        <a href="https://shell.azure.com/" target="_blank" rel="noopener noreferrer">{t('Open Cloud Shell')} <ArrowUpRight size={14}/></a>
      </Button>
    </div>
    {command ? <>
      <p>{t('Choose Bash. Run this command once to create a new app and grant Reader access across each selected subscription.')}</p>
      <div className={styles.script}>
        <div className={styles.commandBar}>
          <code>Bash</code>
          <Button type="button" size="sm" variant="ghost" onClick={copy}
            aria-label={feedback==='copied'?t('Copied'):t('Copy command')}>
            {feedback==='copied'?<Check/>:<Copy/>}
            <span role="status">{feedback==='copied'?t('Copied'):t('Copy command')}</span>
          </Button>
        </div>
        <textarea ref={script} aria-label={t('Run in Azure Cloud Shell')} readOnly spellCheck={false} dir="ltr" wrap="off"
          value={command} rows={Math.min(15,command.split('\n').length)}/>
      </div>
      {feedback==='manual' && <p role="status">{t('Clipboard unavailable. The text is selected for copying.')}</p>}
    </> : <p role="status">{selected ? t('Check the tenant and subscription IDs.') : t('Select at least one subscription to generate the command.')}</p>}
  </section>
}

function AccessForm({info,completed,separate=false}:{info:AccessInfo;separate?:boolean;completed:(message:Check & {saved:boolean})=>void}) {
  const {t,formatNumber}=useI18n()
  const {accounts,subscriptions,connection}=info
  const [creating,setCreating]=useState(false)
  const [account,setAccount]=useState(separate ? '' : connection ? connection.accountId || '' : accounts[0]?.accountId || '')
  const app=accounts.find(a=>a.accountId===account)
  const [tenant,setTenant]=useState(connection?.tenantId || subscriptions[0]?.tenantId || '')
  const [application,setApplication]=useState(separate ? '' : connection?.clientId || '')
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
  const overLimit=scopes.length>maxAzureSubscriptions
  const command=creating ? azureReaderCommand(tenantId,scopes.map(s=>s.subscriptionId)) : ''
  function toggleCreation() {
    // Start a separate app with the current tenant and selected subscriptions.
    // Never carry an existing service account's credentials into the new form.
    if (!creating) {
      setTenant(tenantId)
      setAccount('')
      setApplication('')
      if (secret.current) secret.current.value=''
    }
    setConfirmed(false)
    setError('')
    setCreating(!creating)
  }
  function resetScope(){setSelected({});setConfirmed(false);setError('');if(secret.current)secret.current.value=''}
  async function submit(action:'save'|'check'|'remove') {
    setBusy(action);setError('')
    try {
      const reader=action==='save'?{tenantId,clientId,accountId:app?.accountId,secret:secret.current?.value,
        scopes,costs,confirmed:canCompare && confirmed}:undefined
      const result=await applicationRequest<Check>(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action,source:info.source.id,reader})})
      completed({...result,saved:action==='save'})
    } catch(e) {setError(e instanceof Error?e.message:'Unable to check Azure access.')}
    finally {setBusy('');if(secret.current)secret.current.value=''}
  }
  const tenantField=<label>{t('Tenant ID')}<select value={tenant} onChange={e=>{setTenant(e.target.value);resetScope()}}>
    {[...new Set(subscriptions.map(s=>s.tenantId))].map(id=><option key={id}>{id}</option>)}
  </select></label>
  const clientField=<label><span>{t('Client ID')}{!app && <code> · appId</code>}</span>
    <input required value={application} onChange={e=>setApplication(e.target.value)}/></label>
  const secretField=<label><span>{t('Client secret')}{!app && <code> · password</code>}</span>
    <input type="password" ref={secret} required autoComplete="new-password" disabled={!info.secure}
      aria-describedby={info.secure?undefined:'azure-secret-help'}
      placeholder={!info.secure?'':connection&&!creating?t('Re-enter the secret to save changes'):t('Enter the secret value')}/>
  </label>
  // Carry only the form mode across origins. No account IDs, scopes or secrets in links.
  const port=typeof window==='undefined'?'':window.location.port
  const localUrl='http://127.0.0.1'+(port?':'+port:'')+'/settings/data-sources/azure'+(app?'':'?app=separate')
  const secureWarning=!info.secure && <Notice>
    <div id="azure-secret-help" className={styles.secretHelp}>
      <span>{t('Client secret entry is disabled over HTTP. Use HTTPS from another device or open localhost on the Open Backup UI server.')}</span>
      {!app && <span>{t('Already created the app? Use its appId and password and select the same subscriptions. Do not run the script again.')}</span>}
      <Button asChild variant="outline" size="sm">
        <a href={localUrl} target="_blank" rel="noopener noreferrer">{t('Open on localhost')} <ArrowUpRight size={14}/></a>
      </Button>
    </div>
  </Notice>
  return <div className={styles.layout}>
    <form className={ops.panel} onSubmit={e=>{e.preventDefault();void submit('save')}} autoComplete="off">
      <fieldset disabled={!!busy}>
        <section>
          <div className={styles.heading}>
            <h2><KeyRound size={17}/>{creating?t('Create a read-only app'):t('Application')}</h2>
            <Button type="button" variant="outline" size="sm" onClick={toggleCreation}>
              {creating?<ArrowLeft/>:<Terminal/>}{creating?t('Use an existing app'):t('Create with Cloud Shell')}
            </Button>
          </div>
          {creating ? <>
            {tenantField}
            <p>{t('You need permission to register an app and assign roles in each subscription.')}</p>
            {!info.secure && <Notice>{t('Enter the secret over HTTPS or on localhost on the server.')}</Notice>}
          </> : <>
          <label>{t('Microsoft Entra application')}
            <select value={account} onChange={e=>{setAccount(e.target.value);setApplication('');resetScope()}}>
              {accounts.map(a=><option key={a.accountId} value={a.accountId}>{a.name} · {t('Veeam service account')}</option>)}
              <option value="">{t('Separate read-only application')}</option>
            </select>
          </label>
          {app ? <dl><dt>{t('Tenant ID')}</dt><dd>{tenantId}</dd><dt>{t('Client ID')}</dt><dd>{clientId}</dd></dl> :
            <div className={styles.fields}>{tenantField}{clientField}</div>}
          {secretField}
          {secureWarning}
          {app && <p>{t('Veeam shares IDs only. New secrets inherit all app permissions. Prefer a separate read-only app.')}</p>}
          {separate && !app && info.secure && <p>{t('Already created the app? Use its appId and password and select the same subscriptions. Do not run the script again.')}</p>}
          </>}
        </section>
        <section>
          <h2><Wallet size={17}/>{t('Subscriptions and spending')}</h2>
          <label className={styles.tick}><input type="checkbox" checked={costs} onChange={e=>{setCosts(e.target.checked);setConfirmed(false)}}/>{t('Show actual costs in Cost Atlas')}</label>
          {costs && <p>{t('Cost Atlas finds backup resources automatically. Enter groups only to narrow the billing scope.')}</p>}
          {!eligible.length && <Notice>{t('No active public Azure subscriptions for this app.')}</Notice>}
          {eligible.map(s=><div key={s.id} className={styles.scope}>
            <label className={styles.tick}><input type="checkbox" checked={s.id in selected} onChange={e=>{
              const next={...selected}
              if(e.target.checked)next[s.id]=''
              else delete next[s.id]
              setSelected(next);setConfirmed(false)
            }}/><span>{s.name}<small>{s.id}</small></span></label>
            {costs && s.id in selected && <label>{t('Backup resource groups (optional)')}
              <input value={selected[s.id]} placeholder={t('Comma-separated names')} onChange={e=>{
                setSelected({...selected,[s.id]:e.target.value});setConfirmed(false)
              }}/></label>}
          </div>)}
          {overLimit && <Notice>{t('Select up to {count} subscriptions.',{count:formatNumber(maxAzureSubscriptions)})}</Notice>}
          {creating && costs && scopes.some(s=>s.groups.length) && <p>{t('Resource group filters limit the costs shown here. The app can read the entire subscription.')}</p>}
          {canCompare && <label className={styles.tick}><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>
            {t('These groups match exactly the backup costs in this forecast. Show variance.')}</label>}
        </section>
        {creating && !overLimit && <CloudShell key={command} command={command} selected={scopes.length}/>}
        {creating && <section>
          <h2><KeyRound size={17}/>{t('Application credentials')}</h2>
          <p>{t('Copy appId and password from the output. Store the password securely. Azure shows it only once.')}</p>
          <div className={styles.fields}>{clientField}{secretField}</div>
          {secureWarning}
        </section>}
        {error && <Notice error>{accessError(error,t)}</Notice>}
        <footer><span>{t('{count} selected',{count:formatNumber(scopes.length)})}</span>
          <Button type="submit" disabled={!scopes.length || overLimit || (creating && !command) || !info.secure || !clientId || (!!account && !app)}><ShieldCheck size={15}/>{busy==='save'?t('Checking…'):t('Test and save')}</Button>
        </footer>
      </fieldset>
    </form>
    <aside className={ops.panel}>
      <section><h2><Cloud size={17}/>{info.source.name}</h2>
        <strong>{connection?.environment?t('Server-managed VM access'):connection?t('Azure access configured'):t('Azure access optional')}</strong>
        <p>{connection && !connection.environment ? t('Access is saved for this appliance and account. Changes require the secret.') :
          t('The appliance alone provides forecasts, recovery history and readiness.')}</p>
        {connection && !connection.environment && <>
          <Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={()=>void submit('check')}>{busy==='check'?t('Checking…'):t('Test saved access')}</Button>
          <details><summary>{t('Disconnect Azure access')}</summary>
            <p>{t('Only the saved credential is removed. The Entra app and Veeam account remain.')}</p>
            <Button type="button" variant="outline" size="sm" disabled={!!busy} onClick={()=>void submit('remove')}>{t('Remove saved access')}</Button>
          </details>
        </>}
      </section>
      <section><h2>{t('Azure permissions')}</h2>
        <p>{t('Subscription Reader includes VM details, IP addresses and cost queries.')}</p>
        <p>{t('For billing only, use Cost Management Reader on each selected subscription.')}</p>
        <p>{t('Open Backup UI only reads data and encrypts the credential on this server.')}</p>
      </section>
    </aside>
  </div>
}
