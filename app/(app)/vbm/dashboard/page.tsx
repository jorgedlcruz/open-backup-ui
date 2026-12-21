// Open Backup UI v1.6.0
import { getRequestI18n } from '@/lib/i18n/server'
import { VbmDashboard } from '@/components/vbm-dashboard/vbm-dashboard'
export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: `Microsoft 365 · ${t('Operations')} | Open Backup UI` }
}
export const dynamic = 'force-dynamic'
export default function DashboardPage() { return <VbmDashboard/> }
