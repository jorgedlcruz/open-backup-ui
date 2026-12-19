'use client'
// Open Backup UI v1.6.0
import type { ReactNode } from 'react'
import Link from 'next/link'
import { Aperture, ChevronDown, RefreshCw } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { azureViews, type AzureView } from '@/lib/vbazure/navigation'
import ops from '@/components/operations/operations.module.css'
import styles from './azure.module.css'

export function AzureHeader({view, sourceName, asOf, refreshing, onRefresh, actions}: {
  view: AzureView; sourceName?: string; asOf?: string; refreshing: boolean; onRefresh: () => void; actions?: ReactNode
}) {
  const {t, formatDate} = useI18n()
  const current = azureViews.find(item => item.id === view)!
  return <header className={ops.header}>
    <div>
      <h1>{t(current.title)}</h1>
      <p className={styles.source}>{sourceName && <span>{sourceName}</span>}
        {asOf && <time dateTime={asOf}>{t('Updated')} {formatDate(asOf, {month:'short',day:'numeric',hour:'2-digit', minute:'2-digit', timeZone:'UTC'})} UTC</time>}
      </p>
    </div>
    <div className={ops.headerControls}>
      <Popover>
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline"><Aperture className={ops.success}/>{t('Azure Lens')}<ChevronDown /></Button>
        </PopoverTrigger>
        <PopoverContent align="end" className={styles.picker}>
          {azureViews.map(({id,href,title,detail,icon:Icon}) => <Link key={id} href={href} prefetch={false} aria-current={id === view ? 'page' : undefined}>
            <Icon size={19}/><span><strong>{t(title)}</strong><small>{t(detail)}</small></span>
          </Link>)}
        </PopoverContent>
      </Popover>
      <Button size="sm" variant="outline" onClick={onRefresh} disabled={refreshing}>
        <RefreshCw className={refreshing ? 'animate-spin' : undefined} />{t('Refresh')}
      </Button>
      {actions}
    </div>
  </header>
}
