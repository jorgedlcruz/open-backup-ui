'use client'
// Open Backup UI v1.6.0
import { useState } from 'react'
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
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
import { AzureWarning, duration, hrefFor, labels, Status, useAzureFormats } from './presentation'
import { updateQuery } from './inventory-table'
import ops from '@/components/operations/operations.module.css'
import inv from '@/components/investigation/investigation.module.css'
import azure from './azure.module.css'
import styles from './job.module.css'

const statuses:AzureStatus[] = ['failed','warning','running','success','other']
const timestamp = (locale:string, at?:string) => at ? new Date(at).toLocaleString(locale,{
  month:'short', day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZone:'UTC',
}) : '—'

async function copyLink(id:string, session:string, t:ReturnType<typeof useI18n>['t']) {
  const path = '/vbazure/jobs/'+encodeURIComponent(id)+'?'+new URLSearchParams({session})
  try {
    await navigator.clipboard.writeText(new URL(path,window.location.origin).href)
    toast.success(t('Session link copied.'))
  } catch {
    updateQuery({session})
    toast.info(t('Use the address bar to copy this session link.'))
  }
}

function EvidenceList({run,log,items}:{run:JobRun;log?:JobLogEntry[];items?:JobWorkload[]}) {
  const { bytes, number, rate } = useAzureFormats()
  const { t, locale } = useI18n()
  const [q,setQuery] = useState('')
  const [status,setStatus] = useState('')
  const [page,setPage] = useState(0)
  const nameById = new Map(run.workloads.filter(r=>r.resourceId).map(r=>[r.resourceId.toLowerCase(),r.name]))
  const name = (r:JobLogEntry) => nameById.get(r.resourceId.toLowerCase())||''
  const matches = (result:AzureStatus,values:string[]) => (!status || status===result ||
    (status==='issues' && (result==='warning'||result==='failed'))) &&
    values.some(value=>value.toLowerCase().includes(q.trim().toLowerCase()))
  const entries = log?.filter(r=>matches(r.status,[r.message,r.resourceId,name(r)]))
  const rows = items?.filter(r=>matches(r.status,[r.name,r.type,t(r.type),r.region,r.resourceId,r.group,r.subscription]))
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
      <SearchBox label={log?t('Search log messages or resources'):t('Search workloads or regions')} value={q} onChange={value=>{setQuery(value);setPage(0)}}/>
      <label className={azure.selector}>{t('Result')}<select value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}>
        <option value="">{t('All')}</option><option value="issues">{t('Warnings and failures')}</option>
        {statuses.map(key=><option key={key} value={key}>{t(labels[key])}</option>)}
      </select></label>
      <Export rows={exported} name={'azure-'+run.id+(log?'-log':'-workloads')}/>
    </div>
    {!all.length ? <Empty>{status||q?t('No matching records'):log?t('No matching log entries reported.'):t('No workload results reported for this run.')}</Empty> :
      entries ? <div className={inv.logs}>
        {entries.slice(start,start+size).map((entry,i)=><div className={inv.logRecord} key={i}>
          <div className={inv.logMeta}><Status status={entry.status}/><time>{timestamp(locale,entry.at)} UTC</time></div>
          <div><div className={inv.logTitle}>{entry.message||'—'}</div>
            {(entry.duration || name(entry)) && <small>{[name(entry),entry.duration.split('.')[0]].filter(Boolean).join(' · ')}</small>}
          </div>
        </div>)}
      </div> :
      <div className={ops.tableScroll}><table className={ops.table+' '+azure.grid} aria-label={t('Workload results')}>
        <thead><tr><th>{t('Workload')}</th><th>{t('Latest result')}</th><th>{t('Duration')}</th><th>{t('Transferred')}</th><th>{t('Rate')}</th></tr></thead>
        <tbody>{rows?.slice(start,start+size).map(item=>{
          const attempt = item.attempts[0]
          return <tr key={item.id}>
            <td><button type="button" className={azure.titleLink}
              onClick={()=>updateQuery({session:run.id,object:item.id,attempt:null})}>{item.name}</button>
              <span className={azure.secondary}>{[item.region,t(item.type)].filter(Boolean).join(' · ')}</span></td>
            <td><Status status={item.status}/>{item.attempts.length>1 && <span className={azure.secondary}>{t('Attempts')} · {number(item.attempts.length)}</span>}</td>
            <td>{duration(attempt?.at,attempt?.end)}</td>
            <td>{bytes(attempt?.transferred)}</td>
            <td>{rate(attempt?.rate)}</td>
          </tr>
        })}</tbody>
      </table></div>}
    {!!all.length && <Pager page={current} count={all.length} size={size} onChange={setPage} label={log?t('Log entries'):t('Workloads')}/>}
  </>
}

function WorkloadDetails({job,run,workload}:{job:AzureJobDetail;run:JobRun;workload:JobWorkload}) {
  const { bytes, rate } = useAzureFormats()
  const { t, locale } = useI18n()
  const query = useSearchParams()
  const requested = query.get('attempt')
  const task = requested ? workload.attempts.find(row=>row.id===requested) : workload.attempts[0]
  const object = job.objects.find(o=>o.resourceId.toLowerCase()===workload.resourceId.toLowerCase())
  const log = workloadLog(run.log,workload)
  return <Sheet open onOpenChange={open=>{if(!open) updateQuery({object:null,attempt:null})}}>
    <SheetContent className={azure.sheet+' '+styles.drawer}>
      <SheetHeader>
        <SheetTitle>{workload.name}</SheetTitle>
        <SheetDescription>{[t(workload.type),workload.region,workload.subscription,workload.group].filter(Boolean).join(' · ')||t('Workload details')}</SheetDescription>
      </SheetHeader>
      <div className={styles.top}>
        {workload.attempts.length>1 && <label className={azure.selector}>{t('Attempt')}
          <select value={task?.id??''} onChange={event=>updateQuery({attempt:event.target.value})}>
            {workload.attempts.map(row=><option key={row.id} value={row.id}>{timestamp(locale,row.at)} · {t(labels[row.status])}</option>)}
          </select></label>}
        {task && <Status status={task.status}/>}
        {object && <>
          <Link href={hrefFor('objects',{object:object.id})} className={azure.headerLink}>{t('Protected object')} <ArrowUpRight size={13}/></Link>
          <Link href={hrefFor('atlas',{days:'30',policy:job.policy.id,object:object.id})} className={azure.headerLink}>{t('Object Atlas')} <ArrowUpRight size={13}/></Link>
        </>}
      </div>
      {task ? <dl className={inv.facts}>
        <div><dt>{t('Started (UTC)')}</dt><dd>{timestamp(locale,task.at)}</dd></div>
        <div><dt>{t('Finished (UTC)')}</dt><dd>{timestamp(locale,task.end)}</dd></div>
        <div><dt>{t('Duration')}</dt><dd>{duration(task.at,task.end)}</dd></div>
        <div><dt>{t('Processing rate')}</dt><dd>{rate(task.rate)}</dd></div>
        <div><dt>{t('Source size')}</dt><dd>{bytes(task.total)}</dd></div>
        <div><dt>{t('Read')}</dt><dd>{bytes(task.read)}</dd></div>
        <div><dt>{t('Processed')}</dt><dd>{bytes(task.processed)}</dd></div>
        <div><dt>{t('Transferred')}</dt><dd>{bytes(task.transferred)}</dd></div>
      </dl> : <Notice>{t('No matching attempt was returned for this workload.')}</Notice>}
      <h3 className={styles.logHeader}>{t('Workload log')} · {t('All attempts in this session')}</h3>
      {log.length ? <EvidenceList run={run} log={log}/> :
        <Empty>{t('No log entries were tagged with this workload ID. See the session log for general events.')}</Empty>}
    </SheetContent>
  </Sheet>
}

export function JobWorkspace({job,run}:{job:AzureJobDetail;run:JobRun}) {
  const { bytes, number } = useAzureFormats()
  const { t, locale } = useI18n()
  const query = useSearchParams()
  const logs = query.get('view')==='log'
  const objectId = query.get('object')
  const raw = job.objects.find(o=>o.id===objectId)?.resourceId ?? objectId
  const workload = raw && run.workloads.find(row=>row.id.toLowerCase()===raw.toLowerCase())
  const summary = statuses.map(status=>({status,count:run.workloads.filter(w=>w.status===status).length})).filter(row=>row.count)
  const issue = run.log.find(e=>e.status==='failed') || run.log.find(e=>e.status==='warning')
  return <div className={inv.workspace}>
    <section className={ops.panel} aria-label={t('Selected policy session')}>
      <header className={inv.sessionHead}>
        <div>
          <div className={ops.eyebrow}>{t(run.type)}</div>
          <h2>{timestamp(locale,run.at)} UTC</h2>
          <code>{run.id}</code>
        </div>
        <div className={inv.actions}><Status status={run.status}/>
          <Button size="sm" variant="outline" onClick={()=>copyLink(job.policy.id,run.id,t)}><Clipboard/>{t('Copy session link')}</Button>
        </div>
      </header>
      <dl className={inv.facts}>
        <div><dt>{t('Duration')}</dt><dd>{duration(run.at,run.end)}</dd></div>
        <div><dt>{t('Read')}</dt><dd>{bytes(runBytes(run,'read'))}</dd></div>
        <div><dt>{t('Processed')}</dt><dd>{bytes(runBytes(run,'processed'))}</dd></div>
        <div><dt>{t('Transferred')}</dt><dd>{bytes(runBytes(run,'transferred'))}</dd></div>
      </dl>
      <div className={inv.relations}><span>{t('Ended')} · {run.end ? timestamp(locale,run.end)+' UTC':'—'}</span>
        <span>{t('Regions')} · {run.regions.join(', ')||'—'}</span></div>
      {issue && <div className={inv.message} data-tone={issue.status==='failed'?'danger':'warning'}>
        <small>{t(labels[issue.status])} · {t('Session log')}</small>{issue.message}</div>}
      {run.warnings.map(warning=><Notice key={warning}><AzureWarning message={warning}/></Notice>)}
      <div className={styles.summary}>
        <span>{t('Protection summary')}</span>
        <strong>{t('Workloads')} · {number(run.workloads.length)}{!run.complete && (run.expected!=null ? ' / '+number(run.expected) : ' · '+t('Partial'))}</strong>
        <div className={styles.bar}>{summary.map(row=><span key={row.status} data-status={row.status} style={{flex:row.count}}/>)}</div>
        {summary.map(row=><span key={row.status}><i data-status={row.status}/>{t(labels[row.status])} {row.count}</span>)}
      </div>
    </section>
    <section className={ops.panel}>
      <div className={styles.nav+' '+styles.tabs}>
        <button onClick={()=>updateQuery({view:null,session:run.id})} aria-pressed={!logs}><Server size={15}/>{t('Workloads')} · {run.workloads.length}</button>
        <button onClick={()=>updateQuery({view:'log',session:run.id,object:null,attempt:null})} aria-pressed={logs}><FileText size={15}/>{t('Session log')} · {run.log.length}</button>
      </div>
      {logs ? <EvidenceList key="log" run={run} log={run.log}/> : <EvidenceList key="workloads" run={run} items={run.workloads}/>}
    </section>
    {workload ? <WorkloadDetails job={job} run={run} workload={workload}/> :
      objectId && <Notice>{t('This object was not returned for the selected run.')} <button className={azure.titleLink}
        onClick={()=>updateQuery({object:null,attempt:null})}>{t('Clear object selection')}</button></Notice>}
  </div>
}
