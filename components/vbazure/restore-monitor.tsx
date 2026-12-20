'use client'
// Open Backup UI v1.6.0
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, FolderOpen, RefreshCw } from 'lucide-react'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { hrefFor } from '@/lib/vbazure/links'
import type { RecoveryProgress } from '@/lib/vbazure/recovery'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/investigation/shared'
import { DataLoading } from '@/components/ui/data-loading'
import { stamp, Status } from './presentation'
import { AzureFileBrowser } from './file-browser'
import ops from '@/components/operations/operations.module.css'
import ui from './azure.module.css'
import styles from './restore.module.css'

export function RecoveryMonitor({source,session}:{source:string;session:string}) {
  const [data,setData] = useState<RecoveryProgress>()
  const [error,setError] = useState<Error>()
  const [refresh,setRefresh] = useState(0)
  const [closing,setClosing] = useState(false)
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
        if (result.fileSession?.stopping || (!result.ended && ['running','other'].includes(result.status))) {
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
  const unavailable=error instanceof ApplicationRequestError && [404,410].includes(error.status)
  const ended=data && files && !files.active && !files.stopping && (data.ended || ['success','warning','failed'].includes(data.status))
  // Veeam reports an operator closing the file browser as Canceled.
  const closed=ended && data.state==='Canceled'
  const heading=ended && (closed || data.status!=='failed') ? 'File recovery closed' : data?.state || 'Awaiting status'
  const back=hrefFor('objects',files?.objectId ? {object:files.objectId} : files?.vm ? {q:files.vm} : {})
  const returnLink=<Button asChild variant="outline" size="sm"><Link href={back}>
    {files?.objectId ? 'View restore points' : 'Protected Data'}<ArrowUpRight/>
  </Link></Button>
  return <div className={ops.console}>
    <header className={ops.header}>
      <div><h1>{files ? 'File recovery' + (files.vm ? ' · '+files.vm : '') : 'Recovery session'}</h1>
        <p>{files?.pointTime ? 'Restore point · '+stamp(files.pointTime)+' UTC' : session}</p></div>
      <div className={ops.headerControls}>
        <Button variant="outline" size="sm" asChild><Link href="/vbazure/sessions?view=recovery">Recovery sessions <ArrowUpRight/></Link></Button>
        <Button variant="outline" size="sm" onClick={()=>setRefresh(r=>r+1)}><RefreshCw/>Refresh</Button>
      </div>
    </header>
    {unavailable ? <section className={ops.panel}>
      <div className={styles.sectionTitle}>
        <div role="status"><h2>Recovery session unavailable</h2>
          <p>Veeam could not find this session. Check Recovery sessions before starting another recovery.</p></div>
        {returnLink}
      </div>
    </section> : error && <Notice error>{error.message} Check the appliance session before starting another recovery.</Notice>}
    {!data && !error && <DataLoading status="Reading the recovery session…"/>}
    {!unavailable && files?.active && <AzureFileBrowser source={source} session={session} vm={files.vm} ready={files.ready}
      stopping={closing || files.stopping} onStopRequested={()=>setClosing(true)}/>}
    {data && !unavailable && <section className={ops.panel}>
      <div className={styles.sectionTitle}>
        <div><h2>{heading}</h2>
          <p>Started {stamp(data.started)} UTC{data.ended && !files?.stopping && ' · Finished '+stamp(data.ended)+' UTC'}</p>
          {files && <p>Session · {session}</p>}</div>
        {!closed && <Status status={data.status}/>}
      </div>
      {ended && <div className={styles.sectionTitle}>
        <div role="status">The file browser is closed. Choose a restore point to start a new session.</div>
        {returnLink}
      </div>}
      <div className={styles.content}>
        {!files && data.fileUrl && !closing && !data.ended && <Button asChild variant="outline" size="sm"><a href={data.fileUrl} target="_blank" rel="noreferrer"><FolderOpen/>Open Veeam portal<ArrowUpRight/></a></Button>}
        <h3>Latest log entries</h3>
        {!data.log.length && <p className={styles.muted}>No log entries are available yet.</p>}
        <div>{data.log.map((entry,i)=><div key={i} className={ui.event}>
          <div className={ui.line}><time>{stamp(entry.at)} UTC</time><Status status={entry.status}/></div>
          <p>{entry.message}</p>
        </div>)}</div>
      </div>
    </section>}
  </div>
}
