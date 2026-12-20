// Open Backup UI v1.6.0
import type { Metadata } from 'next'
import { getRequestI18n } from '@/lib/i18n/server'
import { PulseHistoryDirectory } from '@/components/overview/pulse-directory'
import { pulseSources, readInitialPulseSnapshots } from '@/lib/server/pulse-sources'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getRequestI18n()
  return { title: `${t('Backup history')} | ${t('Protection Pulse')}` }
}
export const dynamic = 'force-dynamic'
export default async function HistoryPage() {
  const [sources,snapshots] = await Promise.all([pulseSources(),readInitialPulseSnapshots()])
  return <PulseHistoryDirectory key={JSON.stringify(sources)} sources={sources} initialHasIaas={snapshots.vbr?.inventory?.value.iaasConfigured ?? undefined}/>
}
