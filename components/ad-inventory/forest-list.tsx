'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { useEffect,useState } from 'react'
import { ArrowRight, Network, Plus, RefreshCw } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { useDisplayFormat } from '@/components/providers/use-display-format'
import { Button } from '@/components/ui/button'
import ops from '@/components/operations/operations.module.css'
import type { Forest, ForestJob } from '@/lib/ad-inventory/model'

export const home='/vbr/inventory/active-directory'
interface Records {records?:Forest[]; complete?:boolean; record?:Forest; protecting?:ForestJob[]|null}
export function ForestList({id}:{id?:string}){
  const {t}=useI18n()
  const {date}=useDisplayFormat()
  const [generation,refresh]=useState(0)
  const [data,setData]=useState<Records|null>(null), [error,setError]=useState('')
  const [query,setQuery]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    setData(null); setError('')
    fetch('/api/vbr/ad-inventory'+(id?'?id='+encodeURIComponent(id):''),{cache:'no-store',signal:controller.signal}).then(async res=>{
      const payload=await res.json()
      if(!res.ok)throw new Error(payload.error||'Unable to load forests.')
      if(!controller.signal.aborted)setData(payload)
    }).catch(err=>{if(!controller.signal.aborted)setError(err.message)})
    return ()=>controller.abort()
  },[id,generation])
  const rec=data?.record
  const protectCount=(f:Forest)=>f.topologyKnown?f.controllers.filter(c=>c.status==='Protected').length:'—'
  return <main className={ops.console}>
    <header className={ops.header}><div><h1>{rec?.name||t(id?'Forest details':'Active Directory')}</h1>
      <p>{t(id?'Domain controller protection and the backup jobs that provide it.':'Monitor protection across Active Directory forests and their domain controllers.')}</p></div>
      <div className={ops.headerControls}><Button size="sm" variant="outline" onClick={()=>refresh(generation+1)}><RefreshCw size={15}/>{t('Refresh')}</Button>
      {!id&&<Button asChild size="sm"><Link href={home+'/add'}><Plus size={15}/>{t('Add forest')}</Link></Button>}</div></header>
    {error?<p className={ops.notice} role="alert">{t(error)}</p>:!data?<p role="status">{t('Loading…')}</p>:
      rec?<div className={ops.mainColumn}><section className={ops.panel}><div className={ops.panelHeading}><h2>{t('Forest summary')}</h2></div>
      <div className="grid gap-4 px-5 pb-5 sm:grid-cols-4">{[[t('Connection'),t(rec.connection)],[t('SLA monitoring'),t(rec.mode||'Unknown')],[t('Last rescan'),date(rec.lastScan)],[t('Next rescan'),date(rec.nextScan)]].map(([key,value])=><div key={key}><small className="text-muted-foreground">{key}</small><p>{value}</p></div>)}</div></section>
      <section className={ops.panel}><div className={ops.panelHeading}><h2>{t('Domain controllers')}</h2></div><div className={ops.tableScroll}><table className={ops.table}><thead><tr>{['Name','Domain','Protection'].map(s=><th key={s}>{t(s)}</th>)}</tr></thead><tbody>{rec.controllers.map(c=><tr key={c.fqdn}><td>{c.fqdn}</td><td>{c.domain}</td><td>{t(c.status)}</td></tr>)}</tbody></table></div>
      {!rec.controllers.length&&<p className={ops.panelFoot}>{t(rec.topologyKnown?'No domain controllers reported.':'Domain controller status is unavailable.')}</p>}</section>
      <section className={ops.panel}><div className={ops.panelHeading}><h2>{t('Protecting jobs')}</h2></div>{data.protecting?.map(j=><Link className="flex items-center justify-between border-t px-5 py-3 text-sm" href={'/vbr/jobs/'+encodeURIComponent(j.jobId)} key={j.jobId}>{j.jobName}<ArrowRight size={15}/></Link>)}
      {!data.protecting?.length&&<p className={ops.panelFoot}>{t(data.protecting?'No protecting jobs reported.':'Protecting job information is unavailable.')}</p>}</section></div>
      :<section className={ops.panel}><div className={ops.panelHeading}><h2>{t('Forests')}</h2><input className="h-9 rounded-md border bg-background px-3 text-sm" aria-label={t('Search forests')} placeholder={t('Search forests')} value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <div className={ops.tableScroll}><table className={ops.table}><thead><tr>{['Forest','Connection','SLA monitoring','Protected controllers','Last rescan'].map(s=><th key={s}>{t(s)}</th>)}</tr></thead>
      <tbody>{data.records?.filter(f=>f.name.toLowerCase().includes(query.toLowerCase())).map(f=><tr key={f.id}><td><Link href={home+'/'+f.id} className="inline-flex items-center gap-2 font-semibold"><Network size={15}/>{f.name}<ArrowRight size={14}/></Link></td><td>{t(f.connection)}</td><td>{t(f.mode||'Unknown')}</td><td>{protectCount(f)}</td><td>{date(f.lastScan)}</td></tr>)}</tbody></table></div>
      {!data.records?.some(f=>f.name.toLowerCase().includes(query.toLowerCase()))&&<p className={ops.panelFoot}>{t(query?'No matching forests.':'No Active Directory forests registered.')}</p>}
      {data.complete===false&&<p className={ops.panelFoot}>{t('Only part of the forest inventory could be loaded.')}</p>}</section>}
  </main>
}
