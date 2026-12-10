'use client'
// Open Backup UI v1.5.0
import Link from 'next/link'
import { ArrowRight, ExternalLink, Plug } from 'lucide-react'
import { Empty, Loading, Notice, Status, useEvidence } from '@/components/investigation/shared'
import { InventoryWizard, InventoryStepPanel, InventoryWizardActions } from '@/components/inventory-catalog/inventory-wizard'
import { ProxmoxRegistration } from './proxmox-registration'
import { useI18n } from '@/components/providers/i18n-provider'
import { useDisplayFormat } from '@/components/providers/use-display-format'
import { applicationRequest } from '@/lib/api/application-request'
import type { CatalogResult } from '@/lib/inventory-catalog/model'
import s from '@/components/job-builder/builder.module.css'

const load = (signal: AbortSignal) => applicationRequest<CatalogResult>('/api/vbr/inventory-catalog', {signal})

export function PluginInventory({platform, name, readOnly}: {platform: string; name: string; readOnly: boolean}) {
  const { t, formatNumber } = useI18n()
  const { date } = useDisplayFormat()
  const { data, error, loading } = useEvidence(load, 0)
  const plugin = data?.plugins.find(p => p.key === platform)
  const label = t('Platform configuration')
  const title = t(name)
  if (plugin && platform === 'proxmox' && data?.canRegister && !readOnly) return <ProxmoxRegistration/>
  const consoleUrl = readOnly ? undefined : data?.consoleUrl
  return <InventoryWizard title={title} sourceName={data?.sourceName} steps={[{label}]} step={0} summaryTitle={title}
    summaryRows={plugin ? [
      {label: t('Protected workloads'), value: (plugin.protectedCount === null ? '—' : formatNumber(plugin.protectedCount)) + (plugin.partial ? ' · ' + t('Partial') : '')},
      ...(plugin.lastJob ? [
        {label: t('Last backup run'), value: <Link className={s.link} href={plugin.lastJob.href}>{plugin.lastJob.name}</Link>},
        {label: t('Last run'), value: date(plugin.lastJob.date)},
        {label: t('Last result'), value: plugin.lastJob.result ? <Status value={plugin.lastJob.result}/> : '—'},
      ] : []),
    ] : []}>
    {error && <Notice error>{error}</Notice>}
    {loading && <Loading/>}
    {data && (plugin ? <InventoryStepPanel title={label} icon={<Plug size={18}/>}>
      {plugin.cloudHistoryUnavailable && <Notice>{t('Cloud policy history is unavailable. Cloud tiles show the available job history.')}</Notice>}
      {consoleUrl && <p>{t('The provider plug-in opens its registration wizard from its tile in VBR Inventory.')}</p>}
      <InventoryWizardActions>
        <Link href={'/vbr/infrastructure/managed-servers?platform='+platform} className={s.button}>{t('View managed servers')}<ArrowRight size={14}/></Link>
        {consoleUrl && <a href={consoleUrl} className={s.primary}>{t('Open VBR Inventory')}<ExternalLink size={14}/></a>}
      </InventoryWizardActions>
    </InventoryStepPanel> : <Empty>{t('This platform is unavailable on the connected backup server.')}</Empty>)}
  </InventoryWizard>
}
