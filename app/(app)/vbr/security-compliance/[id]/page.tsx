// Open Backup UI v1.6.0
import { getRequestI18n } from '@/lib/i18n/server'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { CompliancePage } from '@/components/security-compliance/compliance-page'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: t('Security check') }
}
export default async function Page({params}:{params:Promise<{id:string}>}) {
  const {id} = await params
  if (!z.string().uuid().safeParse(id).success) notFound()
  return <CompliancePage id={id}/>
}
