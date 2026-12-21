'use client'
// Open Backup UI v1.6.0
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import { useI18n } from '@/components/providers/i18n-provider'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowUpRight, FileText, FolderOpen, FolderTree, Loader2, Map, RefreshCw } from 'lucide-react'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { hrefFor } from '@/lib/vbazure/links'
import { mountMinutes, recoveryPollDelay, type RecoveryProgress } from '@/lib/vbazure/recovery'
import { fileEvent, mountTimeout } from '@/lib/vbazure/recovery-messages'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Notice } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { Status, useAzureFormats } from './presentation'
import { AzureFileBrowser, CloseFileSession } from './file-browser'
import { VmRestoreDiagram } from './vm-restore-diagram'
import activity from '@/components/activity/session.module.css'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './restore.module.css'

export function RecoveryMonitor({source,session}:{source:string;session:string}) {
  const { stamp } = useAzureFormats()
  const { t, formatNumber, formatDate } = useI18n()
  const [data,setData] = useState<RecoveryProgress>()
  const [checkedAt,setCheckedAt] = useState(0)
  const [error,setError] = useState<Error>()
  const [refresh,setRefresh] = useState(0)
  const [closing,setClosing] = useState(false)
  const [transferring,setTransferring] = useState(false)
  const [tab,setTab] = useState('')
  useEffect(()=>{
    const readTab=()=>setTab(window.location.hash.slice(1))
    readTab()
    window.addEventListener('hashchange',readTab)
    return ()=>window.removeEventListener('hashchange',readTab)
  },[])
  function selectTab(value:string) {
    setTab(value)
    const url=new URL(window.location.href)
    if (url.hash==='#'+value) return
    url.hash=value
    window.history.replaceState(window.history.state,'',url)
  }
  useEffect(()=>{
    const control = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function read() {
      try {
        const result=await applicationRequest<RecoveryProgress>('/api/vbazure/restore?'+new URLSearchParams({source,session}),
          {signal:control.signal})
        if (control.signal.aborted) return
        setError(undefined)
        setData(result)
        setCheckedAt(Date.now())
        const delay = recoveryPollDelay(result)
        if (delay) timer=setTimeout(read, closing ? 2500 : delay)
      } catch (err) {
        if (control.signal.aborted) return
        setError(err instanceof Error ? err : new Error('Could not read the recovery session.'))
        const delay = err instanceof ApplicationRequestError && recoveryPollDelay(undefined, err)
        if (delay) timer=setTimeout(read, delay)
      }
    }
    void read()
    return ()=>{control.abort(); clearTimeout(timer)}
  },[source,session,refresh,closing])
  const files=data?.fileSession
  const vm=data?.vmRestore
  const pointTime=files?.pointTime || vm?.pointTime
  const name=files?.vm || vm?.source.name || vm?.target.name || data?.resource
  const title=files ? 'File recovery' : vm ? 'VM recovery' : data?.operation || 'Recovery session'
  const browsing=files?.active && files.ready && !closing && !files.stopping
  // Follow the mount as it becomes ready unless the operator chose the log.
  const activeTab=tab==='session-log' ? tab : browsing ? 'guest-files' : vm ? 'recovery-map' : 'session-log'
  const unavailable=error instanceof ApplicationRequestError && [404,410].includes(error.status)
  const retrying=error instanceof ApplicationRequestError && recoveryPollDelay(undefined, error)
  const minutes=data && !closing ? mountMinutes(data, checkedAt) : undefined
  const ended=data && files && !files.active && !files.stopping && (data.ended || ['success','warning','failed'].includes(data.status))
  // Veeam reports an operator closing the file browser as Canceled.
  const closed=ended && data.state==='Canceled'
  const timedOut=ended && data.status==='failed' && data.log.some(entry=>mountTimeout(entry.message))
  const heading=data?.saved ? t('Last known state')+' · '+t(data.state) : ended && (closed || data.status!=='failed') ? 'File recovery closed' :
    files?.active && (closing || files.stopping) ? 'Closing file recovery' :
    files?.active && !files.ready ? 'Mounting the restore point' : data?.state || 'Awaiting status'
  const back=hrefFor('objects',files?.objectId ? {object:files.objectId} : files?.vm ? {q:files.vm} : {})
  const returnLink=<Button asChild variant="outline" size="sm"><Link href={back}>
    {files?.objectId ? t('Restore points') : t('Protected Data')}<ArrowUpRight/>
  </Link></Button>
  return <main className={ops.console}>
    <header className={ops.header}>
      <div className="min-w-0 break-words">
        <Link className={activity.back} href="/vbazure/recovery-center"><ArrowLeft size={14}/>{t('Recovery Center')}</Link>
        <h1>{t(title)}{name && ' · '+name}</h1>
        {pointTime && <p>{t('Restore point')} · {stamp(pointTime)} UTC</p>}
      </div>
      <div className={activity.commands}>
        {data && !unavailable && !closed && <Status status={data.status}/>}
        {files?.active && !unavailable && !closing && !files.stopping &&
          <CloseFileSession source={source} session={session} transferring={transferring}
            onStopRequested={()=>{setClosing(true);selectTab('session-log')}}/>}
        <Button variant="outline" size="sm" onClick={()=>setRefresh(r=>r+1)}><RefreshCw/>{t('Refresh')}</Button>
      </div>
    </header>
    {unavailable ? <section className={ops.panel}>
      <div className={styles.sectionTitle}>
        <div role="status"><h2>{t('Recovery session unavailable')}</h2>
          <p>{t('Check Recovery Center before starting another recovery.')}</p></div>
        {returnLink}
      </div>
    </section> : error && <Notice error>{azureMessage(t, error.message)} {retrying ? t('Retrying the status check automatically.') : t('Check Recovery Center before starting another recovery.')}</Notice>}
    {!data && !error && <DataLoading status={t('Loading…')}/>}
    {data?.saved && <Notice>{t('Saved summary only. Live logs and actions are unavailable.')}</Notice>}
    {data && !unavailable && <section className={ops.panel}>
      <Tabs value={activeTab} onValueChange={selectTab} className="gap-0">
        <TabsList className={activity.tabs} aria-label={t('Recovery session')}>
          <TabsTrigger value="session-log" onClick={()=>{if (activeTab==='session-log') selectTab('session-log')}}>
            <FileText/>{t('Session')}<small aria-hidden>{formatNumber(data.log.length)}</small>
          </TabsTrigger>
          {files && <TabsTrigger value="guest-files" disabled={!browsing}>
            {files.active && !browsing ? <Loader2 className="motion-safe:animate-spin"/> : <FolderTree/>}{t('Files')}
          </TabsTrigger>}
          {vm && <TabsTrigger value="recovery-map"><Map/>{t('Details')}</TabsTrigger>}
        </TabsList>
        <TabsContent value="session-log">
          <div className={styles.sectionTitle}>
            <div><h2 role="status">{timedOut ? t('Mount failed') : t(heading)}</h2>
              {timedOut && <p role="alert">{t('The worker timed out. Files will not appear in this session.')}</p>}
              <p>{t('Started')} {stamp(data.started)} UTC{data.ended && !files?.stopping && ' · '+t('Finished')+' '+stamp(data.ended)+' UTC'}</p>
              {minutes !== undefined && <p className={styles.muted}>
                {t('Waiting for the worker')} · {formatNumber(minutes, {style:'unit',unit:'minute',unitDisplay:'short'})}
                {' · '}{t('Last checked')} {formatDate(new Date(checkedAt), {timeStyle:'medium',timeZone:'UTC'})} UTC
              </p>}
              {minutes !== undefined && !error && <p>{tab === 'session-log'
                ? t('The Files tab will be available when the worker finishes mounting the restore point.')
                : t('Files will open automatically when the worker finishes mounting the restore point.')}</p>}
              {ended && <p>{t('Choose a restore point to start a new session.')}</p>}</div>
            {ended && returnLink}
            {!files && data.fileUrl && !data.ended && <Button asChild variant="outline" size="sm"><a href={data.fileUrl} target="_blank" rel="noreferrer"><FolderOpen/>{t('Open Veeam portal')}<ArrowUpRight/></a></Button>}
          </div>
          <div className={styles.content}>
            <h3>{t('Session log')}</h3>
            {!data.log.length && <p className={styles.muted}>{t('No log entries yet.')}</p>}
            <div>{data.log.map((entry,i)=><div key={i} className={ui.event}>
              <div className={ui.line}><time>{stamp(entry.at)} UTC</time><Status status={entry.status}/></div>
              <p>{files ? fileEvent(t,entry.message) : entry.message}</p>
            </div>)}</div>
          </div>
          <footer className={ops.panelFoot}>{t('Session')} · {session}</footer>
        </TabsContent>
        {/* Keep the folder, cart, transfer and download frame alive while inspecting logs. */}
        {browsing && <TabsContent value="guest-files" forceMount hidden={activeTab!=='guest-files'} className={activity.filePanel}>
          <AzureFileBrowser source={source} session={session} vm={files.vm} transferring={transferring} onBusy={setTransferring}/>
        </TabsContent>}
        {vm && <TabsContent value="recovery-map">
          <VmRestoreDiagram details={vm} status={data.state==='Canceled' ? 'other' : data.status}/>
        </TabsContent>}
      </Tabs>
    </section>}
  </main>
}
