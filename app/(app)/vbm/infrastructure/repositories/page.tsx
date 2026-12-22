// Open Backup UI v1.6.0
import { getRequestI18n } from '@/lib/i18n/server'
import { RepositoryConsole } from '@/components/vbm-repositories/repository-console'
export const dynamic='force-dynamic'
export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: `Microsoft 365 · ${t('Backup Repositories')} | ${t('Operations')}` }
}
export default function Page(){return <RepositoryConsole/>}
