// Open Backup UI v1.6.0
import type { Metadata } from 'next'
import { getRequestI18n } from '@/lib/i18n/server'
import { PulseWorkloadDirectory } from '@/components/overview/pulse-directory'
import { pulseSources, readInitialPulseSnapshots } from '@/lib/server/pulse-sources'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getRequestI18n()
  return { title: `${t('Workloads')} | ${t('Protection Pulse')}` }
}
export const dynamic = 'force-dynamic'
export default async function WorkloadsPage() {
  const [sources,snapshots] = await Promise.all([pulseSources(),readInitialPulseSnapshots()])
  return <PulseWorkloadDirectory key={JSON.stringify(sources)} sources={sources} initialHasIaas={snapshots.vbr?.inventory?.value.iaasConfigured ?? undefined}/>
}
