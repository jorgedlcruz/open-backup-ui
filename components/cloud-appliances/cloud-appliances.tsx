'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { useCallback, useState } from 'react'
import { ArrowLeft, ArrowRight, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, Loading, Notice, Pager, Panel, Status, useEvidence } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import { applicationRequest } from '@/lib/api/application-request'
import { providerInfo, type CloudApplianceInventory, type CloudProvider } from '@/lib/cloud-appliances/model'
import { serverHref } from '@/lib/managed-servers/model'
import ops from '@/components/operations/operations.module.css'
import styles from './cloud-appliances.module.css'

export function CloudAppliances({provider}: {provider: CloudProvider}) {
  const { t, formatNumber } = useI18n()
  const [revision, refresh] = useState(0)
  const [page, setPage] = useState(0)
  const load = useCallback((signal: AbortSignal) => applicationRequest<CloudApplianceInventory>('/api/vbr/cloud-appliances/' + provider, {signal}), [provider])
  const { data, loading, error } = useEvidence(load, revision)
  const name = providerInfo(provider).name
  const activePage = Math.min(page, Math.max(0, Math.ceil((data?.servers.length || 0) / 10) - 1))
  return <main className={ops.console}>
    <Link className={ops.backLink} href="/vbr/inventory"><ArrowLeft size={14}/>{t('Inventory')}</Link>
    <header className={ops.header}><div><h1>{name}</h1>{data && <p>{t('Backup server')} · {data.source}</p>}</div>
      <Button variant="outline" disabled={loading} onClick={() => refresh(n => n + 1)}><RefreshCw size={14}/>{t('Refresh')}</Button></header>
    {error && <Notice error>{error}</Notice>}
    {!data && loading && <Loading>{t('Loading cloud appliances…')}</Loading>}
    {data && !data.enabled && <Empty>{t('The provider plug-in is unavailable on the connected backup server.')}</Empty>}
    {data?.enabled && <div className={styles.stack}>
      <Panel title="Registered appliances">
        {!data.complete && <Notice>{t('VBR returned a partial list of appliances.')}</Notice>}
        {data.servers.length === 0 ? <Empty>{t('No appliances registered for this provider.')}</Empty> : <>
          <div className={ops.tableScroll}><table className={ops.table}><thead><tr><th>{t('Appliance')}</th><th>{t('Status')}</th><th>{t('Description')}</th></tr></thead>
            <tbody>{data.servers.slice(activePage * 10, activePage * 10 + 10).map(row => {
              const service = row.platformServiceDetails?.tag
              const href = serverHref(row.id) + (service ? '?' + new URLSearchParams({service}) : '')
              return <tr key={href}><td><Link className={ops.textLink} href={href}>{row.name}<ArrowRight size={13}/></Link></td>
                <td><Status value={row.status || 'Unknown'}/></td><td>{row.description || '—'}</td></tr>
            })}</tbody></table></div>
          {data.servers.length > 10 && <Pager label="Cloud appliances" page={activePage} onChange={setPage} count={data.servers.length}/>}
        </>}
      </Panel>
      <section id="setup" className={styles.setup}><Panel title="Appliance setup">
        <div className={styles.content}>
          <div><span>{t('Visible cloud credential records in VBR')}</span><strong>{data.accountCount === null ? t('Unavailable') : formatNumber(data.accountCount)}</strong></div>
          <Button asChild><Link href={'/vbr/inventory/providers/' + provider + '/setup'}>{t('Configure')}<ArrowRight size={14}/></Link></Button>
        </div>
      </Panel></section>
    </div>}
  </main>
}
