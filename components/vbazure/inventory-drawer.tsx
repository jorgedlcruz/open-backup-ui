'use client'
// Open Backup UI v1.6.0
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import { useCallback, useState } from 'react'
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
import { ArrowUpRight, CalendarDays } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Loading, Notice, useEvidence } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import type { AzureSessionDetail } from '@/lib/vbazure/collect-session'
import type { AzureInventory, AzureObject, AzurePolicy, AzureSession } from '@/lib/vbazure/model'
import { updateQuery } from './inventory-table'
import { sessionHref } from '@/lib/vbazure/links'
import { duration, hrefFor, Protection, Status, useAzureFormats } from './presentation'
import styles from './azure.module.css'

function PolicyDetail({policy, data}:{policy:AzurePolicy; data:AzureInventory}) {
  const { number, stamp } = useAzureFormats()
  const { t } = useI18n()
  const objects = data.objects.filter(item=>item.policyIds.includes(policy.id))
  const runs = data.sessions.filter(session=>session.policyId === policy.id)
  const [limit,setLimit] = useState(10)
  return <>
    <dl className={styles.info}>
      <dt>{t('State')}</dt><dd>{policy.enabled ? t('Enabled'):t('Disabled')}</dd>
      <dt>{t('Protection')}</dt><dd><Protection kinds={policy.protection}/></dd>
      {policy.templateName && <><dt>{t('SLA template')}</dt><dd>{policy.templateName}</dd></>}
      <dt>{t('Latest result')}</dt><dd><Status status={policy.status}/></dd>
      <dt>{t('Last run (UTC)')}</dt><dd>{stamp(policy.lastRun)}</dd>
      <dt>{t('Next run (UTC)')}</dt><dd>{policy.mode==='SLA' && !policy.nextRun ? t('Per SLA') : stamp(policy.nextRun)}</dd>
      <dt>{t('Regions')}</dt><dd>{policy.regions.join(', ') || '—'}</dd>
      {policy.description && <><dt>{t('Description')}</dt><dd>{policy.description}</dd></>}
    </dl>
    {policy.sla?.length ? <section><h3>{t('Service level')}</h3>
      {policy.sla.map(sla=><div key={sla.kind} className={styles.record}>
        <Protection kinds={[sla.kind]}/>
        <span>{t(sla.status.replace('Sla',' SLA').replace('NotExecuted','Not executed'))}{sla.percent != null && ' · '+sla.percent+'%'}</span>
      </div>)}
    </section> : null}
    <section>
      <div className={styles.line}>
        <h3>{t('Protected objects')} · {number(policy.objectCount)}</h3>
        <Link className={styles.headerLink} href={hrefFor('objects',{policy:policy.id})}>{t('View objects')} <ArrowUpRight size={14}/></Link>
      </div>
      {objects.slice(0,8).map(item => <Link className={styles.record} key={item.id} href={hrefFor('objects',{object:item.id})}>
        <strong className={styles.titleLink}>{item.name}</strong>{item.region}
      </Link>)}
    </section>
    <section>
      <div className={styles.line}>
        <h3>{t('Session history')} · {number(runs.length)}</h3>
        <Link className={styles.headerLink} href={hrefFor('sessions',{policy:policy.id})}>{t('All sessions')} <ArrowUpRight size={14}/></Link>
      </div>
      {!runs.length && <p className={styles.secondary}>{t('No runs reported in this window.')}</p>}
      {runs.slice(0,limit).map(session=><Link key={session.id} className={styles.record} href={sessionHref(session.id,policy.id)}>
        <div><strong className={styles.titleLink}>{t(session.kind)}</strong>
          <span className={styles.secondary}>{stamp(session.at)} UTC · {duration(session.at,session.end)}</span>
        </div>
        <Status status={session.status}/>
      </Link>)}
      {limit < runs.length && <Button variant="ghost" size="sm" onClick={()=>setLimit(limit+20)}>{t('Show more sessions')}</Button>}
    </section>
  </>
}

function ObjectDetail({item, data, point}:{item:AzureObject; data:AzureInventory; point:string|null}) {
  const { bytes, stamp } = useAzureFormats()
  const { t } = useI18n()
  const policies = data.policies.filter(policy=>item.policyIds.includes(policy.id))
  const [kind,setKind] = useState('')
  const [limit,setLimit] = useState(20)
  const selected = item.points.find(row=>row.id === point)
  const points = item.points.filter(row=>!kind || row.kind === kind)
  const ordered = selected && !kind ? [selected, ...points.filter(row=>row.id !== point)] : points
  return <>
    <dl className={styles.info}>
      <dt>{t('Subscription')}</dt><dd>{item.subscription||'—'}</dd>
      <dt>{t('Resource group')}</dt><dd>{item.resourceGroup||'—'}</dd>
      <dt>{t('Source size')}</dt><dd>{bytes(item.sizeBytes)}</dd>
      <dt>{t('Protection')}</dt><dd><Protection kinds={item.protection}/></dd>
      <dt>{t('Jobs & policies')}</dt><dd>{policies.length ? policies.map(p=>
        <Link className={styles.headerLink} href={hrefFor('jobs',{policy:p.id})} key={p.id}>{p.name}<ArrowUpRight size={13}/></Link>) : '—'}</dd>
    </dl>
    <div className={styles.tags}>
      <Button asChild variant="outline" size="sm"><Link href={hrefFor('atlas',{object:item.id,days:'30'})}><CalendarDays/>{t('Object Atlas')}</Link></Button>
      <Button asChild variant="outline" size="sm"><Link href={hrefFor('atlas',{object:item.id,mode:'tasks',days:'30'})}>{t('Object sessions')}<ArrowUpRight/></Link></Button>
    </div>
    <div className={styles.line}><h3>{t('Restore points')} · {t('30 days')}</h3>
      <label className={styles.selector}>{t('Protection')}
        <select value={kind} onChange={e=>{setKind(e.target.value);setLimit(20)}}>
          <option value="">{t('All types')}</option>
          {Array.from(new Set(item.points.map(row=>row.kind))).map(value=><option key={value} value={value}>{t(value)}</option>)}
        </select>
      </label>
    </div>
    {!item.pointsComplete && <Notice>{t('Some restore points could not be read.')}</Notice>}
    {point && !selected && <Notice>{t('The selected point is outside this snapshot.')}</Notice>}
    {!ordered.length && <p>{t('No points match these filters.')}</p>}
    <div className={styles.records}>{ordered.slice(0,limit).map(row=>{
      const job = data.policies.find(policy=>policy.id === row.policyId)
      return <div key={row.id} className={styles.record} data-highlight={row.id===point}>
        <div>
          <strong>{stamp(row.at)} UTC</strong>
          <span className={styles.secondary}>{[t(row.kind),row.pointType && t(row.pointType),row.tier && t(row.tier),row.message,job?.name].filter(Boolean).join(' · ')}</span>
          {row.immutableTill && <span className={styles.secondary}>{t('Immutable until')} {stamp(row.immutableTill)} UTC</span>}
          {row.sessionId && <Link className={styles.headerLink} href={sessionHref(row.sessionId,job?.id,{object:item.id})}>{t('View session')} <ArrowUpRight size={13}/></Link>}
        </div>
        <span>{bytes(row.sizeBytes)}</span>
      </div>
    })}</div>
    {ordered.length > limit && <Button variant="outline" onClick={()=>setLimit(limit+25)}>{t('Show more points')}</Button>}
  </>
}

function SessionDetail({session, data}:{session:AzureSession; data:AzureInventory}) {
  const { bytes, stamp } = useAzureFormats()
  const { t } = useI18n()
  const load = useCallback((signal:AbortSignal) => applicationRequest<{data: AzureSessionDetail}>(
    '/api/vbazure?view=session&id='+encodeURIComponent(session.id), {signal}), [session.id])
  const [revision, setRevision] = useState(0)
  const {data:detail, error, loading} = useEvidence(load, revision)
  const job = data.policies.find(p=>p.id===session.policyId)
  return <>
    <dl className={styles.info}>
      <dt>{t('Result')}</dt><dd><Status status={session.status}/></dd>
      <dt>{t('Policy')}</dt><dd>{job ? <Link href={sessionHref(session.id,job.id)}>{job.name}</Link> : session.name}</dd>
      <dt>{t('Started (UTC)')}</dt><dd>{stamp(session.at)}</dd>
      <dt>{t('Duration')}</dt><dd>{duration(session.at, session.end)}</dd>
      <dt>{t('Session ID')}</dt><dd>{session.id}</dd>
    </dl>
    {loading && <Loading>{t('Reading object tasks and session log…')}</Loading>}
    {error && <Notice error>{azureMessage(t, error)} <Button size="sm" variant="outline" onClick={()=>setRevision(n=>n+1)}>{t('Retry')}</Button></Notice>}
    {detail && <>
      {detail.data.warnings.map(text=><Notice key={text}>{t(text)}</Notice>)}
      <section><h3>{t('Object sessions')} · {detail.data.tasks.length}</h3>
        {detail.data.tasks.map((task,i)=>{
          const item = data.objects.find(o=>o.resourceId===task.resourceId)
          return <div className={styles.record} key={i}>
            <div>{item ? <Link className={styles.headerLink} href={hrefFor('objects',{object:item.id})}>{item.name}<ArrowUpRight size={13}/></Link> : task.name || task.resourceId}
              <span className={styles.secondary}>{[item?.region || task.region, duration(task.at,task.end),bytes(task.sizeBytes)].join(' · ')}</span>
            </div><Status status={task.status}/>
          </div>
        })}
      </section>
      <section><h3>{t('Session log')} · UTC</h3>{detail.data.log.map((entry,i)=>
        <div key={i} className={styles.event}><div className={styles.line}><time>{stamp(entry.at)}</time><Status status={entry.status}/></div>
          <p>{entry.message}</p></div>)}
      </section>
    </>}
  </>
}

export function InventoryDrawer({view,id,data,point}: {
  view:'jobs'|'objects'|'sessions'; id:string; data:AzureInventory; point:string|null
}) {
  const { t } = useI18n()
  const job = view==='jobs' && data.policies.find(row=>row.id===id)
  const item = view==='objects' && data.objects.find(row=>row.id===id || row.resourceId===id)
  const run = view==='sessions' && data.sessions.find(row=>row.id===id)
  const title = job ? job.name : item ? item.name : run ? run.name : t('Record unavailable')
  const description = job ? t(job.mode)+' · '+t(job.type) : item ? [t(item.type),item.region].filter(Boolean).join(' · ')
    : run ? t(run.type) : t('This record is outside the current appliance snapshot.')
  const parameter = {jobs:'policy', objects:'object', sessions:'session'}[view]
  return <Sheet open onOpenChange={open=>{if(!open) updateQuery({[parameter]:null,point:null},true)}}>
    <SheetContent className={styles.sheet}>
      <SheetHeader><SheetTitle>{title}</SheetTitle><SheetDescription>{description}</SheetDescription></SheetHeader>
      <div className={styles.details}>
        {job && <PolicyDetail policy={job} data={data}/>}
        {item && <ObjectDetail item={item} data={data} point={point}/>}
        {run && <SessionDetail session={run} data={data}/>}
      </div>
    </SheetContent>
  </Sheet>
}
