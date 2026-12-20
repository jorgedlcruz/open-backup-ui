'use client'
// Open Backup UI v1.6.0
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowUpRight, FileText, FolderOpen, FolderTree, Loader2, Map, RefreshCw } from 'lucide-react'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { hrefFor } from '@/lib/vbazure/links'
import type { RecoveryProgress } from '@/lib/vbazure/recovery'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Notice } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { stamp, Status } from './presentation'
import { AzureFileBrowser, CloseFileSession } from './file-browser'
import { VmRestoreDiagram } from './vm-restore-diagram'
import activity from '@/components/activity/session.module.css'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './restore.module.css'

export function RecoveryMonitor({source,session}:{source:string;session:string}) {
  const [data,setData] = useState<RecoveryProgress>()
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
        if (!result.saved && (result.fileSession?.stopping || (!result.ended && ['running','other'].includes(result.status)))) {
          timer=setTimeout(read,closing || result.fileSession?.stopping ? 2500 : 6000)
        }
      } catch (err) {
        if (!control.signal.aborted) setError(err instanceof Error ? err : new Error('Could not read the recovery session.'))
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
  const ended=data && files && !files.active && !files.stopping && (data.ended || ['success','warning','failed'].includes(data.status))
  // Veeam reports an operator closing the file browser as Canceled.
  const closed=ended && data.state==='Canceled'
  const heading=data?.saved ? 'Last known state · '+data.state : ended && (closed || data.status!=='failed') ? 'File recovery closed' :
    files?.active && (closing || files.stopping) ? 'Closing file recovery' :
    files?.active && !files.ready ? 'Mounting the restore point' : data?.state || 'Awaiting status'
  const back=hrefFor('objects',files?.objectId ? {object:files.objectId} : files?.vm ? {q:files.vm} : {})
  const returnLink=<Button asChild variant="outline" size="sm"><Link href={back}>
    {files?.objectId ? 'View restore points' : 'Protected Data'}<ArrowUpRight/>
  </Link></Button>
  return <main className={ops.console}>
    <header className={ops.header}>
      <div className="min-w-0 break-words">
        <Link className={activity.back} href="/vbazure/recovery-center"><ArrowLeft size={14}/>Recovery Center</Link>
        <h1>{title}{name && ' · '+name}</h1>
        {pointTime && <p>Restore point · {stamp(pointTime)} UTC</p>}
      </div>
      <div className={activity.commands}>
        {data && !unavailable && !closed && <Status status={data.status}/>}
        {files?.active && !unavailable && !closing && !files.stopping &&
          <CloseFileSession source={source} session={session} transferring={transferring}
            onStopRequested={()=>{setClosing(true);selectTab('session-log')}}/>}
        <Button variant="outline" size="sm" onClick={()=>setRefresh(r=>r+1)}><RefreshCw/>Refresh</Button>
      </div>
    </header>
    {unavailable ? <section className={ops.panel}>
      <div className={styles.sectionTitle}>
        <div role="status"><h2>Recovery session unavailable</h2>
          <p>Veeam could not find this session. Check Recovery Center before starting another recovery.</p></div>
        {returnLink}
      </div>
    </section> : error && <Notice error>{error.message} Check the appliance session before starting another recovery.</Notice>}
    {!data && !error && <DataLoading status="Reading the recovery session…"/>}
    {data?.saved && <Notice>Saved recovery summary. Veeam no longer returns this session. Live logs and recovery actions are unavailable.</Notice>}
    {data && !unavailable && <section className={ops.panel}>
      <Tabs value={activeTab} onValueChange={selectTab} className="gap-0">
        <TabsList className={activity.tabs} aria-label="Recovery session">
          <TabsTrigger value="session-log" onClick={()=>{if (activeTab==='session-log') selectTab('session-log')}}>
            <FileText/>Session<small aria-hidden>{data.log.length}</small>
          </TabsTrigger>
          {files && <TabsTrigger value="guest-files" disabled={!browsing}>
            {files.active && !browsing ? <Loader2 className="motion-safe:animate-spin"/> : <FolderTree/>}Files
          </TabsTrigger>}
          {vm && <TabsTrigger value="recovery-map"><Map/>Details</TabsTrigger>}
        </TabsList>
        <TabsContent value="session-log">
          <div className={styles.sectionTitle}>
            <div role="status"><h2>{heading}</h2>
              <p>Started {stamp(data.started)} UTC{data.ended && !files?.stopping && ' · Finished '+stamp(data.ended)+' UTC'}</p>
              {ended && <p>The file browser is closed. Choose a restore point to start a new session.</p>}</div>
            {ended && returnLink}
            {!files && data.fileUrl && !data.ended && <Button asChild variant="outline" size="sm"><a href={data.fileUrl} target="_blank" rel="noreferrer"><FolderOpen/>Open Veeam portal<ArrowUpRight/></a></Button>}
          </div>
          <div className={styles.content}>
            <h3>Session log</h3>
            {!data.log.length && <p className={styles.muted}>No log entries are available yet.</p>}
            <div>{data.log.map((entry,i)=><div key={i} className={ui.event}>
              <div className={ui.line}><time>{stamp(entry.at)} UTC</time><Status status={entry.status}/></div>
              <p>{entry.message}</p>
            </div>)}</div>
          </div>
          <footer className={ops.panelFoot}>Session · {session}</footer>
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
