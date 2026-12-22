// Open Backup UI v1.6.0
import { notFound } from 'next/navigation'
import { UnstructuredOperations } from '@/components/unstructured-data/unstructured-operations'
import { validId } from '@/lib/investigation/model'

import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Unstructured source investigation') + ' | Open Backup UI' }
}
export default async function SourcePage({params}:{params:Promise<{id:string}>}) {
  const {id}=await params
  if(!validId(id))notFound()
  return <UnstructuredOperations id={id.toLowerCase()}/>
}
