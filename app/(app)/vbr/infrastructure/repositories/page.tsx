// Open Backup UI v1.6.0
import { RepositoryList } from "@/components/repositories/repository-list"

import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Backup Repositories'), description: t('Manage your backup repositories and capacity.') }
}

export default function BackupRepositoriesPage() {
    return <RepositoryList />
}
