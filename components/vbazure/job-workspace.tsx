'use client'
// Open Backup UI v1.6.0
import { useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ArrowUpRight, Clipboard, FileText, Server } from 'lucide-react'
import { toast } from 'sonner'
import { Empty, Notice, Pager, SearchBox } from '@/components/investigation/shared'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Export } from '@/components/vbm-jobs/shared'
import { runBytes, workloadLog, type JobLogEntry, type JobRun, type JobWorkload } from '@/lib/vbazure/job-session'
import type { AzureJobDetail } from '@/lib/vbazure/job'
import type { AzureStatus } from '@/lib/vbazure/model'
import { bytes, duration, hrefFor, labels, number, Status } from './presentation'
import { updateQuery } from './inventory-table'
import ops from '@/components/operations/operations.module.css'
import inv from '@/components/investigation/investigation.module.css'
import azure from './azure.module.css'
import styles from './job.module.css'

const statuses:AzureStatus[] = ['failed','warning','running','success','other']
const rate = (n?:number) => n==null?'—':bytes(n)+'/s'
const timestamp = (at?:string) => at ? new Date(at).toLocaleString(undefined,{
  month:'short', day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZone:'UTC',
}) : '—'

async function copyLink(id:string, session:string) {
  const path = '/vbazure/jobs/'+encodeURIComponent(id)+'?'+new URLSearchParams({session})
  try {
    await navigator.clipboard.writeText(new URL(path,window.location.origin).href)
    toast.success('Session link copied.')
  } catch {
    updateQuery({session})
    toast.info('Use the address bar to copy this session link.')
  }
}

function EvidenceList({run,log,items}:{run:JobRun;log?:JobLogEntry[];items?:JobWorkload[]}) {
  const [q,setQuery] = useState('')
  const [status,setStatus] = useState('')
  const [page,setPage] = useState(0)
  const nameById = new Map(run.workloads.filter(r=>r.resourceId).map(r=>[r.resourceId.toLowerCase(),r.name]))
  const name = (r:JobLogEntry) => nameById.get(r.resourceId.toLowerCase())||''
  const matches = (result:AzureStatus,values:string[]) => (!status || status===result ||
    (status==='issues' && (result==='warning'||result==='failed'))) &&
    values.some(value=>value.toLowerCase().includes(q.trim().toLowerCase()))
  const entries = log?.filter(r=>matches(r.status,[r.message,r.resourceId,name(r)]))
  const rows = items?.filter(r=>matches(r.status,[r.name,r.type,r.region,r.resourceId,r.group,r.subscription]))
    .sort((a,b)=>statuses.indexOf(a.status)-statuses.indexOf(b.status)||a.name.localeCompare(b.name))
  const all = entries || rows || []
  const size = log ? 20 : 10
  const current = Math.min(page,Math.max(0,Math.ceil(all.length/size)-1))
  const start = current*size
  const exported = entries?.map(e=>({...e,workload:name(e)})) ?? rows?.flatMap<Record<string,unknown>>(w=>w.attempts.length ?
    w.attempts.map(a=>({workload:w.name,resource:w.resourceId,region:w.region,...a})) :
    [{workload:w.name,resource:w.resourceId,region:w.region,status:'other'}]) ?? []
  return <>
    <div className={styles.filters}>
      <SearchBox label={log?'Search log messages or resources':'Search workloads or regions'} value={q} onChange={value=>{setQuery(value);setPage(0)}}/>
      <label className={azure.selector}>Result<select value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}>
        <option value="">All</option><option value="issues">Warnings &amp; failures</option>
        {statuses.map(key=><option key={key} value={key}>{labels[key]}</option>)}
      </select></label>
      <Export rows={exported} name={'azure-'+run.id+(log?'-log':'-workloads')}/>
    </div>
    {!all.length ? <Empty>{status||q?'No matching results.':log?'No matching log entries reported.':'No workload results reported for this run.'}</Empty> :
      entries ? <div className={inv.logs}>
        {entries.slice(start,start+size).map((entry,i)=><div className={inv.logRecord} key={i}>
          <div className={inv.logMeta}><Status status={entry.status}/><time>{timestamp(entry.at)} UTC</time></div>
          <div><div className={inv.logTitle}>{entry.message||'—'}</div>
            {(entry.duration || name(entry)) && <small>{[name(entry),entry.duration.split('.')[0]].filter(Boolean).join(' · ')}</small>}
          </div>
        </div>)}
      </div> :
      <div className={ops.tableScroll}><table className={ops.table+' '+azure.grid} aria-label="Workload results">
        <thead><tr><th>Workload</th><th>Latest result</th><th>Duration</th><th>Transferred</th><th>Rate</th></tr></thead>
        <tbody>{rows?.slice(start,start+size).map(item=>{
          const attempt = item.attempts[0]
          return <tr key={item.id}>
            <td><button type="button" className={azure.titleLink}
              onClick={()=>updateQuery({session:run.id,object:item.id,attempt:null})}>{item.name}</button>
              <span className={azure.secondary}>{[item.region,item.type].filter(Boolean).join(' · ')}</span></td>
            <td><Status status={item.status}/>{item.attempts.length>1 && <span className={azure.secondary}>{item.attempts.length} attempts</span>}</td>
            <td>{duration(attempt?.at,attempt?.end)}</td>
            <td>{bytes(attempt?.transferred)}</td>
            <td>{rate(attempt?.rate)}</td>
          </tr>
        })}</tbody>
      </table></div>}
    {!!all.length && <Pager page={current} count={all.length} size={size} onChange={setPage} label={log?'log entries':'workloads'}/>}
  </>
}

function WorkloadDetails({job,run,workload}:{job:AzureJobDetail;run:JobRun;workload:JobWorkload}) {
  const query = useSearchParams()
  const requested = query.get('attempt')
  const task = requested ? workload.attempts.find(row=>row.id===requested) : workload.attempts[0]
  const object = job.objects.find(o=>o.resourceId.toLowerCase()===workload.resourceId.toLowerCase())
  const log = workloadLog(run.log,workload)
  return <Sheet open onOpenChange={open=>{if(!open) updateQuery({object:null,attempt:null})}}>
    <SheetContent className={azure.sheet+' '+styles.drawer}>
      <SheetHeader>
        <SheetTitle>{workload.name}</SheetTitle>
        <SheetDescription>{[workload.type,workload.region,workload.subscription,workload.group].filter(Boolean).join(' · ')||'Workload details'}</SheetDescription>
      </SheetHeader>
      <div className={styles.top}>
        {workload.attempts.length>1 && <label className={azure.selector}>Attempt
          <select value={task?.id??''} onChange={event=>updateQuery({attempt:event.target.value})}>
            {workload.attempts.map(row=><option key={row.id} value={row.id}>{timestamp(row.at)} · {labels[row.status]}</option>)}
          </select></label>}
        {task && <Status status={task.status}/>}
        {object && <>
          <Link href={hrefFor('objects',{object:object.id})} className={azure.headerLink}>Protected object <ArrowUpRight size={13}/></Link>
          <Link href={hrefFor('atlas',{days:'30',policy:job.policy.id,object:object.id})} className={azure.headerLink}>Object Atlas <ArrowUpRight size={13}/></Link>
        </>}
      </div>
      {task ? <dl className={inv.facts}>
        <div><dt>Started (UTC)</dt><dd>{timestamp(task.at)}</dd></div>
        <div><dt>Finished (UTC)</dt><dd>{timestamp(task.end)}</dd></div>
        <div><dt>Duration</dt><dd>{duration(task.at,task.end)}</dd></div>
        <div><dt>Processing rate</dt><dd>{rate(task.rate)}</dd></div>
        <div><dt>Source size</dt><dd>{bytes(task.total)}</dd></div>
        <div><dt>Read</dt><dd>{bytes(task.read)}</dd></div>
        <div><dt>Processed</dt><dd>{bytes(task.processed)}</dd></div>
        <div><dt>Transferred</dt><dd>{bytes(task.transferred)}</dd></div>
      </dl> : <Notice>No matching attempt was returned for this workload.</Notice>}
      <h3 className={styles.logHeader}>Workload log · All attempts in this session</h3>
      {log.length ? <EvidenceList run={run} log={log}/> :
        <Empty>No log entries were tagged with this workload ID. See the session log for general events.</Empty>}
    </SheetContent>
  </Sheet>
}

export function JobWorkspace({job,run}:{job:AzureJobDetail;run:JobRun}) {
  const query = useSearchParams()
  const logs = query.get('view')==='log'
  const objectId = query.get('object')
  const raw = job.objects.find(o=>o.id===objectId)?.resourceId ?? objectId
  const workload = raw && run.workloads.find(row=>row.id.toLowerCase()===raw.toLowerCase())
  const summary = statuses.map(status=>({status,count:run.workloads.filter(w=>w.status===status).length})).filter(row=>row.count)
  const issue = run.log.find(e=>e.status==='failed') || run.log.find(e=>e.status==='warning')
  return <div className={inv.workspace}>
    <section className={ops.panel} aria-label="Selected policy session">
      <header className={inv.sessionHead}>
        <div>
          <div className={ops.eyebrow}>{run.type}</div>
          <h2>{timestamp(run.at)} UTC</h2>
          <code>{run.id}</code>
        </div>
        <div className={inv.actions}><Status status={run.status}/>
          <Button size="sm" variant="outline" onClick={()=>copyLink(job.policy.id,run.id)}><Clipboard/>Copy session link</Button>
        </div>
      </header>
      <dl className={inv.facts}>
        <div><dt>Duration</dt><dd>{duration(run.at,run.end)}</dd></div>
        <div><dt>Read</dt><dd>{bytes(runBytes(run,'read'))}</dd></div>
        <div><dt>Processed</dt><dd>{bytes(runBytes(run,'processed'))}</dd></div>
        <div><dt>Transferred</dt><dd>{bytes(runBytes(run,'transferred'))}</dd></div>
      </dl>
      <div className={inv.relations}><span>Ended · {run.end ? timestamp(run.end)+' UTC':'—'}</span>
        <span>Regions · {run.regions.join(', ')||'—'}</span><span>Data totals include retries</span></div>
      {issue && <div className={inv.message} data-tone={issue.status==='failed'?'danger':'warning'}>
        <small>{labels[issue.status]} · Session log</small>{issue.message}</div>}
      {run.warnings.map(warning=><Notice key={warning}>{warning}</Notice>)}
      <div className={styles.summary}>
        <span>Protection summary</span>
        <strong>{number(run.workloads.length)} {run.complete ? 'workloads':'workloads returned'}{!run.complete && run.expected!=null && ' of '+run.expected}</strong>
        <div className={styles.bar}>{summary.map(row=><span key={row.status} data-status={row.status} style={{flex:row.count}}/>)}</div>
        {summary.map(row=><span key={row.status}><i data-status={row.status}/>{labels[row.status]} {row.count}</span>)}
      </div>
    </section>
    <section className={ops.panel}>
      <div className={styles.nav+' '+styles.tabs}>
        <button onClick={()=>updateQuery({view:null,session:run.id})} aria-pressed={!logs}><Server size={15}/>Workloads · {run.workloads.length}</button>
        <button onClick={()=>updateQuery({view:'log',session:run.id,object:null,attempt:null})} aria-pressed={logs}><FileText size={15}/>Session log · {run.log.length}</button>
      </div>
      {logs ? <EvidenceList key="log" run={run} log={run.log}/> : <EvidenceList key="workloads" run={run} items={run.workloads}/>}
    </section>
    {workload ? <WorkloadDetails job={job} run={run} workload={workload}/> :
      objectId && <Notice>This object was not returned for the selected run. <button className={azure.titleLink}
        onClick={()=>updateQuery({object:null,attempt:null})}>Clear object selection</button></Notice>}
  </div>
}
