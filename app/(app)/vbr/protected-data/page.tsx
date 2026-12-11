// Open Backup UI v1.5.0
import { ProtectedDataOperations } from '@/components/protected-data/protected-data-operations'
import { getRequestI18n } from '@/lib/i18n/server'
import { cookies } from 'next/headers'
import { usesVbrApplication } from '@/lib/server/selected-vbr-application'
import { ScopedWorkloads } from '@/components/vbr-console/scoped-tables'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: `${t('Protected Data')} | Open Backup UI` }
}
export default async function ProtectedDataPage() {
  if (usesVbrApplication(await cookies())) return <ScopedWorkloads savedSource/>
  return <ProtectedDataOperations/>
}
