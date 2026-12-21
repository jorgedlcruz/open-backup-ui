// Open Backup UI v1.6.0
import { ProtectionOperations } from '@/components/protection-groups/protection-operations'

import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Protection groups') }
}
export default function ProtectionGroupsPage() { return <ProtectionOperations /> }
