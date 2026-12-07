'use client'
// Open Backup UI v1.4.0
import { useCallback } from 'react'
import { Cloud, ExternalLink } from 'lucide-react'
import { Empty, Loading, Notice, useEvidence } from '@/components/investigation/shared'
import { InventoryWizard, InventoryStepPanel, InventoryWizardActions } from '@/components/inventory-catalog/inventory-wizard'
import { useI18n } from '@/components/providers/i18n-provider'
import { applicationRequest } from '@/lib/api/application-request'
import { providerInfo, type CloudApplianceInventory, type CloudProvider } from '@/lib/cloud-appliances/model'
import s from '@/components/job-builder/builder.module.css'

export function CloudApplianceSetup({provider}: {provider: CloudProvider}) {
  const { t, formatNumber } = useI18n()
  const load = useCallback((signal: AbortSignal) => applicationRequest<CloudApplianceInventory>('/api/vbr/cloud-appliances/' + provider, {signal}), [provider])
  const { data, loading, error } = useEvidence(load, 0)
  const name = providerInfo(provider).name
  const label = t('Appliance setup')
  return <InventoryWizard title={label} sourceName={data?.source} cancelHref={'/vbr/inventory/providers/' + provider}
    steps={[{label}]} step={0} summaryTitle={name} summaryRows={data?.enabled ? [
      {label: t('Registered appliances'), value: formatNumber(data.servers.length) + (data.complete ? '' : ' · ' + t('Partial'))},
      {label: t('Visible cloud credential records in VBR'), value: data.accountCount === null ? t('Unavailable') : formatNumber(data.accountCount)},
    ] : []}>
    {error && <Notice error>{error}</Notice>}
    {loading && <Loading>{t('Loading cloud appliances…')}</Loading>}
    {data && (data.enabled ? <InventoryStepPanel title={name} icon={<Cloud size={18}/>}>
      <p>{t('In VBR, choose {provider} to connect an existing appliance or deploy a new one.', {provider: name})}</p>
      <InventoryWizardActions><a href={data.setupUrl} className={s.primary}>{t('Open appliance setup in VBR')}<ExternalLink size={14}/></a></InventoryWizardActions>
    </InventoryStepPanel> : <Empty>{t('The provider plug-in is unavailable on the connected backup server.')}</Empty>)}
  </InventoryWizard>
}
