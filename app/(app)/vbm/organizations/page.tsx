// Open Backup UI v1.6.0
import { getRequestI18n } from '@/lib/i18n/server'
import { OrganizationsConsole } from '@/components/vbm-organizations/organizations-console'
export const dynamic='force-dynamic'
export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: `Microsoft 365 · ${t('Organizations')} | ${t('Operations')}` }
}
export default function Page() {return <OrganizationsConsole/>}
