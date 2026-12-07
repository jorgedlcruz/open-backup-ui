// Open Backup UI v1.4.0
import { CacheSettingsPage } from '@/components/settings/cache-settings'
import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Data cache') + ' | Open Backup UI' }
}

export default function Page() {
  return <CacheSettingsPage/>
}
