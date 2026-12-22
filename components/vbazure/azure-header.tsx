'use client'
// Open Backup UI v1.6.0
import type { ReactNode } from 'react'
import { AzureLensSwitcher } from './azure-lens-switcher'
import { RefreshCw } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { azureJobSections, azureViews, isAzureLens, type AzureView } from '@/lib/vbazure/navigation'
import ops from '@/components/operations/operations.module.css'
import styles from './azure.module.css'

export function AzureHeader({view, sourceName, asOf, refreshing, onRefresh, actions}: {
  view: AzureView; sourceName?: string; asOf?: string; refreshing: boolean; onRefresh: () => void; actions?: ReactNode
}) {
  const {t, formatDate} = useI18n()
  const current = azureViews.find(item => item.id === view) ?? azureJobSections.find(item => item.id === view)!
  return <header className={ops.header}>
    <div>
      <h1>{t(current.title)}</h1>
      <p className={styles.source}>{sourceName && <span>{sourceName}</span>}
        {asOf && <time dateTime={asOf}>{t('Updated')} {formatDate(asOf, {month:'short',day:'numeric',hour:'2-digit', minute:'2-digit', timeZone:'UTC'})} UTC</time>}
      </p>
    </div>
    <div className={ops.headerControls}>
      {isAzureLens(view) && <AzureLensSwitcher view={view} sourceName={sourceName}/>}
      <Button size="sm" variant="outline" onClick={onRefresh} disabled={refreshing}>
        <RefreshCw className={refreshing ? 'animate-spin' : undefined} />{t('Refresh')}
      </Button>
      {actions}
    </div>
  </header>
}
