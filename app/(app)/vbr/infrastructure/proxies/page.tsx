// Open Backup UI v1.6.0
import { getRequestI18n } from '@/lib/i18n/server'
import { ProxyOperations } from '@/components/proxies/proxy-operations'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return {
    title: t('Proxies & workers'),
    description: t('Review backup proxies and deploy or test Proxmox VE workers.'),
  }
}
export default function BackupProxiesPage() {
  return <ProxyOperations />
}
