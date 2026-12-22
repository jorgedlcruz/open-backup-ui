// Open Backup UI v1.6.0
import { getRequestI18n } from '@/lib/i18n/server'
import { CompliancePage } from '@/components/security-compliance/compliance-page'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Security & Compliance') }
}
export default function Page() { return <CompliancePage/> }
