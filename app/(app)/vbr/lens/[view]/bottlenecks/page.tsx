// Open Backup UI v1.5.0
import { notFound } from 'next/navigation'
import { BottleneckSessions } from '@/components/deployment-insights/bottleneck-sessions'
import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title:t('Bottleneck sessions') + ' · ' + t('Deployment insights') }
}

export default async function BottlenecksPage({params}:{params:Promise<{view:string}>}) {
  if ((await params).view !== 'deployment') notFound()
  return <BottleneckSessions/>
}
