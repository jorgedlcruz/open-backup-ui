'use client'
// Open Backup UI v1.6.0
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, FolderOpen, RefreshCw } from 'lucide-react'
import { applicationRequest } from '@/lib/api/application-request'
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
  const [error,setError] = useState('')
  const [refresh,setRefresh] = useState(0)
  const [closing,setClosing] = useState(false)
  useEffect(()=>{
    const control = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    setError('')
    async function read() {
      try {
        const result=await applicationRequest<RecoveryProgress>('/api/vbazure/restore?'+new URLSearchParams({source,session}),
          {signal:control.signal})
        if (control.signal.aborted) return
        setData(result)
        if (result.fileSession?.stopping || (!result.ended && ['running','other'].includes(result.status))) {
          timer=setTimeout(read,closing || result.fileSession?.stopping ? 2500 : 6000)
        }
      } catch (err) { if (!control.signal.aborted) setError((err as Error).message) }
    }
    void read()
    return ()=>{control.abort(); clearTimeout(timer)}
  },[source,session,refresh,closing])
  const files=data?.fileSession
  return <div className={ops.console}>
    <header className={ops.header}>
      <div><h1>{files ? 'File recovery' + (files.vm ? ' · '+files.vm : '') : 'Recovery session'}</h1>
        <p>{files?.pointTime ? 'Restore point · '+stamp(files.pointTime)+' UTC' : session}</p></div>
      <div className={ops.headerControls}>
        <Button variant="outline" size="sm" asChild><Link href="/vbazure/sessions?view=recovery">Recovery sessions <ArrowUpRight/></Link></Button>
        <Button variant="outline" size="sm" onClick={()=>setRefresh(r=>r+1)}><RefreshCw/>Refresh</Button>
      </div>
    </header>
    {error && <Notice error>{error} Check the appliance session before starting another recovery.</Notice>}
    {!data && !error && <DataLoading status="Reading the recovery session…"/>}
    {files?.active && <AzureFileBrowser source={source} session={session} vm={files.vm} ready={files.ready}
      stopping={closing || files.stopping} onStopRequested={()=>setClosing(true)}/>}
    {data && <section className={ops.panel}>
      <div className={styles.sectionTitle}>
        <div><h2>{files && data.ended && data.state==='Canceled' ? 'File recovery closed' : data.state || 'Awaiting status'}</h2>
          <p>Started {stamp(data.started)} UTC{data.ended && !files?.stopping && ' · Finished '+stamp(data.ended)+' UTC'}</p>
          {files && <p>Session · {session}</p>}</div>
        <Status status={data.status}/>
      </div>
      <div className={styles.content}>
        {data.fileUrl && !closing && !data.ended && <Button asChild variant="outline" size="sm"><a href={data.fileUrl} target="_blank" rel="noreferrer"><FolderOpen/>Open Veeam portal<ArrowUpRight/></a></Button>}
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
