'use client'
// Open Backup UI v1.5.0
import { useCallback } from 'react'
import Link from 'next/link'
import { ArrowRight, Boxes, Cloud, CloudCog, FolderTree, HardDrive, Layers3, Network, Plus, RefreshCw, UsersRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/components/providers/i18n-provider'
import { useDisplayFormat } from '@/components/providers/use-display-format'
import { Loading, Notice, Status, useEvidence, useRefresh } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import { addDestination, catalogNames, destinations, type CatalogResult } from '@/lib/inventory-catalog/model'
import ops from '@/components/operations/operations.module.css'
import { pluginSetupHref } from '@/lib/inventory-catalog/platforms'
import { InventoryTileIcon } from './tile-icon'
import styles from './catalog.module.css'

const icons={vmware:Boxes, hyperv:HardDrive, groups:UsersRound, unstructured:FolderTree, entra:CloudCog, directory:Network}
const sections=[{value:true,label:'Configured sources'},{value:false,label:'Available to configure'},{value:null,label:'Configuration unavailable'}] as const
export function InventoryCatalog({readOnly = false}: {readOnly?: boolean}) {
  const { t, formatNumber }=useI18n()
  const {date}=useDisplayFormat()
  const {revision,refresh}=useRefresh()
  const load=useCallback((signal:AbortSignal)=>applicationRequest<CatalogResult>('/api/vbr/inventory-catalog'+(revision?'?refresh=1':''),{signal}),[revision])
  const {data,error,loading}=useEvidence(load,revision)
  const tiles=[...(data?.cards || []).map(card=>({...card,key:card.type,name:t(catalogNames[card.type]),icon:icons[card.type],view:destinations[card.type],add:data?.registrationTypes?.includes(card.type) || data?.canRegister || card.type==='entra' ? addDestination(card.type) : undefined})),
    ...(data?.plugins || []).map(card=>({...card,name:t(card.name),icon:['aws','azure','gcp'].includes(card.key)?Cloud:Layers3,view:data?.canRegister && ['aws','azure','gcp'].includes(card.key) ? '/vbr/inventory/providers/'+card.key : '/vbr/infrastructure/managed-servers?platform='+card.key,add:pluginSetupHref(card.key,!!data?.canRegister)}))]
  return <div className={ops.console}>
    <header className={ops.header}><div><h1>{t('Inventory')}</h1><p>{t('Explore data sources and their latest backup activity.')}</p></div>
      <div className={ops.headerActions}>{data && <span className={ops.source}><span className={ops.dot}/>{data.sourceName}</span>}
      <Button variant="outline" size="sm" disabled={loading} onClick={refresh}><RefreshCw size={15}/>{t('Refresh')}</Button></div></header>
    {error && <Notice error>{error}</Notice>}
    {!data && loading && <Loading>{t('Loading inventory…')}</Loading>}
    {data && <>
      {data.historyPartial && <Notice>{t('Some job results could not be loaded.')}</Notice>}
      {data.plugins.some(card=>card.cloudHistoryUnavailable) && <Notice>{t('Cloud policy history is unavailable. Cloud tiles show the available job history.')}</Notice>}
      {data.pluginsIncomplete && <Notice>{t('Plug-in availability could not be confirmed. Configured servers are shown where available.')}</Notice>}
      {sections.map(section=>{
        const cards=tiles.filter(card=>card.configured===section.value).sort((a,b)=>a.name.localeCompare(b.name))
        if (!cards.length) return null
        return <section key={section.label} className={styles.section}><h2>{t(section.label)}</h2><div className={styles.tiles}>
          {cards.map(card=>{
            const {icon:Icon,name,lastJob:job,view}=card
            const add = readOnly ? undefined : card.add
            return <article key={card.key} className={styles.card}>
              <Link href={card.configured===false && add ? add : view} className={styles.cardHeading}>
                <span className={styles.icon}><InventoryTileIcon platform={card.key} fallback={Icon} native={data.nativeIcons?.includes(card.key) || false}/></span><h3>{name}</h3><ArrowRight size={16} aria-hidden/></Link>
              <dl><div><dt>{card.key==='directory'?t('Protected domain controllers'):t('Protected workloads')}</dt><dd>{card.protectedCount===null ? '—' : formatNumber(card.protectedCount)}{card.partial && <small> · {t('Partial')}</small>}</dd></div>
                <div><dt>{t('Last backup run')}</dt><dd>{job ? <Link className={ops.textLink} title={job.name} href={job.href}>{date(job.date)}</Link> : '—'}</dd></div>
                <div><dt>{t('Last result')}</dt><dd>{job?.result ? <Status value={job.result}/> : '—'}</dd></div></dl>
              <div className={styles.actions}>{card.configured===false && add ? <Link href={view}>{t('View inventory')}<ArrowRight size={13}/></Link> : <span/>}
                {add && <Link href={add} aria-label={t('Configure')+' '+name}><Plus size={14}/>{t('Configure')}</Link>}</div>
            </article>
          })}
        </div></section>
      })}
    </>}
  </div>
}
