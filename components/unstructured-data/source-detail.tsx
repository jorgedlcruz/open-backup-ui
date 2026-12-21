"use client"
// Open Backup UI v1.6.0

import { Trans, useI18n } from '@/components/providers/i18n-provider'

import Link from 'next/link'
import { ArrowUpRight, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, Pager, Panel, SearchBox, date } from '@/components/investigation/shared'
import { backupKey, credentialRef, sourcePath, type Row } from '@/lib/unstructured-data/model'
import { validId } from '@/lib/investigation/model'
import { formatBytes } from '@/lib/restore-points/model'
import { Badge, Cache, CredentialCell, Protection, copyId } from './shared'
import { useState } from 'react'
import ops from '@/components/operations/operations.module.css'
import styles from './unstructured-operations.module.css'

const report=(value?:boolean|null)=>value===true ? 'Enabled':value===false ? 'Disabled':'Not reported'
export function SourceDetail({row}:{row:Row}) {
  const { t } = useI18n()
  const s=row.server,ref=credentialRef(s),proxies=s.processing?.backupProxies
  const [query,setQuery]=useState(''),[jobPage,setJobPage]=useState(0),[backupPage,setBackupPage]=useState(0)
  const jobs=row.jobs.filter(j=>[j.job.name,j.job.id,...j.scopes.flatMap(o=>[o.path,o.container])].join(' ').toLowerCase().includes(query.toLowerCase()))
  const current=Math.min(jobPage,Math.max(0,Math.ceil(jobs.length/5)-1)),currentBackup=Math.min(backupPage,Math.max(0,Math.ceil(row.backups.length/5)-1))
  return <>
    <div className={styles.summary}><Protection row={row}/><p>{t(row.note)}</p><Button variant="outline" size="sm" onClick={()=>copyId(s.id,t)}><Copy size={13}/>{t("Copy ID")}</Button></div>
    <div className={styles.detailGrid}><div>
      <Panel title="Source configuration" subtitle="Connection and processing settings reported by VBR."><dl className={styles.details}>
        <div><dt><Trans>{"Type"}</Trans></dt><dd>{s.type || t("Not reported")}</dd></div><div><dt>{t("Category")}</dt><dd>{t(row.category)}</dd></div>
        <div className={styles.full}><dt>{t("Path / endpoint")}</dt><dd>{sourcePath(s)==='Endpoint not reported' ? t('Endpoint not reported') : sourcePath(s)}</dd></div>
        <div><dt>{t("Friendly name")}</dt><dd>{s.friendlyName || s.account?.friendlyName || s.name || t("Not reported")}</dd></div>
        <div><dt>{t("Region")}</dt><dd>{s.regionDisplayName || s.account?.regionDisplayName || s.account?.regionId || s.regionType || s.account?.regionType || t("Not reported")}</dd></div>
        <div className={styles.full}><dt><Trans>{"Description"}</Trans></dt><dd>{s.description || t("Not reported")}</dd></div>
        <div><dt>{t("Source ID")}</dt><dd>{s.id}</dd></div><div><dt>{t("Managed host")}</dt><dd>{validId(s.hostId) ? <Link className={ops.textLink} href={`/vbr/infrastructure/managed-servers/${s.hostId}`}>{s.hostId}<ArrowUpRight size={12}/></Link>:s.hostId || t("Not reported")}</dd></div>
        {s.storageHostId && <div><dt>{t("Storage host ID")}</dt><dd>{s.storageHostId}</dd></div>}{s.hostType && <div><dt>{t("Host type")}</dt><dd>{s.hostType}</dd></div>}
        <div><dt>{t("I/O control")}</dt><dd>{s.processing?.backupIOControlLevel || t("Not reported")}</dd></div>
        <div><dt>{t("Native change tracking")}</dt><dd>{t(report(s.processing?.nativeChangeTrackingEnabled))}</dd></div>
        <div><dt>{t("Processing mode")}</dt><dd>{s.advancedSettings?.processingMode || t("Not reported")}</dd></div>
        <div><dt>{t("Direct backup fallback")}</dt><dd>{t(report(s.advancedSettings?.directBackupFailoverEnabled))}</dd></div>
        {s.advancedSettings?.storageSnapshotPath && <div className={styles.full}><dt>{t("Storage snapshot path")}</dt><dd>{s.advancedSettings.storageSnapshotPath}</dd></div>}
        <div className={styles.full}><dt>{t("Backup proxy selection")}</dt><dd>{proxies?.autoSelectEnabled===true ? t("Automatic"):proxies?.autoSelectEnabled===false ? t("Manual"):t("Not reported")}
          {proxies?.autoSelectEnabled===false && <div className={styles.badges}>{proxies.proxyIds?.length ? proxies.proxyIds.map(id=>validId(id) ? <Link key={id} className={ops.textLink} href={`/vbr/infrastructure/proxies/${id}`}>{id}<ArrowUpRight size={12}/></Link>:<span key={id}>{id}</span>):t("No selected proxy IDs returned")}</div>}</dd></div>
      </dl><p className={ops.panelFoot}>{t("An inventory registration does not prove source reachability. Proxy selection and I/O controls describe configuration, not current throughput.")}</p></Panel>
      <Panel title="Access metadata" subtitle="Existing credential details and the configured reference."><dl className={styles.details}>
        <div className={styles.full}><dt>{t("Credential record")}</dt><dd><CredentialCell row={row}/></dd></div>
        <div><dt>{t("Credential ID")}</dt><dd>{ref.id || t("Not reported")}</dd></div><div><dt>{t("Access credentials required")}</dt><dd>{s.accessCredentialsRequired===true ? t("Yes"):s.accessCredentialsRequired===false ? t("No"):t("Not reported")}</dd></div>
      </dl></Panel>
      <Panel title="Cache repository" subtitle="Cache configuration and repository state are independent evidence."><div className={styles.card}><Cache row={row}/>{(row.repository?.description || row.repositoryState?.description) && <p>{row.repository?.description || row.repositoryState?.description}</p>}</div>
        <dl className={styles.details}><div><dt>{t("Repository ID")}</dt><dd>{s.processing?.cacheRepositoryId || t("Not reported")}</dd></div><div><dt>{t("Component update required")}</dt><dd>{row.repositoryState?.isOutOfDate===true ? t("Yes"):row.repositoryState?.isOutOfDate===false ? t("No"):t("Not reported")}</dd></div><div><dt><Trans>{"Capacity"}</Trans></dt><dd>{row.repositoryState?.capacityGB!=null && row.repositoryState.capacityGB>=0 ? t("{count} GB", { count: String(row.repositoryState.capacityGB.toLocaleString()) }):t("Not reported")}</dd></div><div><dt>{t("Free space")}</dt><dd>{row.repositoryState?.freeGB!=null && row.repositoryState.freeGB>=0 ? t("{count} GB", { count: String(row.repositoryState.freeGB.toLocaleString()) }):t("Not reported")}</dd></div></dl><p className={ops.panelFoot}>{t("Capacity pressure begins at 85% used. Cache repository health is not a source availability check.")}</p>
      </Panel>
    </div><div>
      <Panel title="Linked backup jobs" subtitle="Explicit source references, selected scope, and latest job results." action={<span className={ops.smallTag}>{row.jobs.length} JOBS</span>}>
        <div className={styles.filters}><SearchBox label="Search linked jobs, paths, or containers" value={query} onChange={v=>{setQuery(v);setJobPage(0)}}/></div>
        {jobs.length ? jobs.slice(current*5,(current+1)*5).map(({job,state,scopes})=><article className={styles.card} key={job.id}><header><Link className={ops.jobName} href={`/vbr/jobs/${job.id}${validId(state?.sessionId) ? `?session=${state.sessionId}`:''}`}>{job.name || job.id}</Link><Badge value={state?.lastResult || 'Result not reported'} tone={state?.lastResult==='Failed' ? 'danger':state?.lastResult==='Warning' ? 'warning':state?.lastResult==='Success' ? 'success':'neutral'}/></header><p>{job.type} · {state?.status || (job.isDisabled===true ? t("Disabled"):t("State not reported"))}</p><small>{t("Last run")} {date(state?.lastRun)} · {t("Next run")} {date(state?.nextRun)}</small>
          {scopes.map((scope,i)=><div className={styles.scope} key={i}><strong>{scope.container || scope.path || t("Scope path not reported")}</strong><div className={styles.muted}>{scope.type || t("Scope type not reported")}</div>
            {!!scope.path && !!scope.container && <div>{scope.path}</div>}
            {(['inclusionMask','exclusionMask','inclusionTagMask','exclusionTagMask','exclusionPathMask'] as const).filter(key=>scope[key]?.length).map(key=><details key={key}><summary>{{inclusionMask:t("Included paths"),exclusionMask:t('Excluded paths'),inclusionTagMask:t("Included tags"),exclusionTagMask:t("Excluded tags"),exclusionPathMask:t("Excluded paths")}[key]} ({scope[key]!.length})</summary><ul>{scope[key]!.map((m,index)=><li key={index}>{m.path || `${m.name || t('Tag')} = ${m.value ?? t("Not reported")}`}{m.type && ` · ${m.type}`}{m.isObjectTag!=null && ` · ${t(m.isObjectTag ? 'Object tag':'Bucket tag')}`}</li>)}</ul></details>)}
          </div>)}
        </article>):<Empty>{row.jobs.length ? t("No linked jobs match this search."):t("No linked jobs returned. Check data coverage before assuming this source is unconfigured.")}</Empty>}
        <Pager page={current} count={jobs.length} size={5} onChange={setJobPage} label="linked jobs"/>
        <p className={ops.panelFoot}>{t("A job may include only selected paths, prefixes, or containers. Job results describe the whole run; per-workload errors are available in job investigation.")}</p>
      </Panel>
      <Panel title="Backup evidence" subtitle="Distinct backup copies and their reported recovery points." action={<span className={ops.smallTag}>{row.backups.length} RECORDS</span>}>
        {row.backups.length ? row.backups.slice(currentBackup*5,(currentBackup+1)*5).map(b=><article className={styles.card} key={backupKey(b)}><header><strong>{b.name || b.id}</strong><Badge value={b.lastRunFailed===true ? 'Last run failed':b.lastRunFailed===false ? 'Last run not failed':'Result not reported'} tone={b.lastRunFailed===true ? 'danger':'neutral'}/></header><p>{b.restorePointsCount ?? t("Unknown")} {t("restore points")} · {b.size!=null && b.size>=0 ? formatBytes(b.size):t("Size not reported")} {t("Approximate object size")}</p><p><Link className={ops.textLink} href={`/vbr/protected-data/restore-points?objectId=${encodeURIComponent(b.id)}&name=${encodeURIComponent(b.name || row.name)}`}>{t("Explore restore points")}<ArrowUpRight size={13}/></Link></p><p><small>{t("Object")} {b.id}<br/>{t("Backup")} {b.backupId || t("Not reported")}</small></p></article>):<Empty>{t("No matching backup objects returned.")} {t(row.note)}</Empty>}
        <Pager page={currentBackup} count={row.backups.length} size={5} onChange={setBackupPage} label="backup records"/>
        <p className={ops.panelFoot}>{t("Counts and sizes are per backup object and may overlap across copies. A backup match alone does not establish full source coverage, freshness, or recovery readiness.")}</p>
      </Panel>
    </div></div>
  </>
}
