// Open Backup UI v1.6.0
import { UnstructuredOperations } from '@/components/unstructured-data/unstructured-operations'

import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Unstructured data') + ' | Open Backup UI' }
}

export default function UnstructuredDataPage() {
    return <UnstructuredOperations />
}
