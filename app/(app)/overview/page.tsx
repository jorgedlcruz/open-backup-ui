// Open Backup UI v1.6.0
import { getRequestI18n } from '@/lib/i18n/server'
import type { Metadata } from 'next'
import { ProtectionOverview } from '@/components/overview/protection-overview'
import { pulseSources, readInitialPulseSnapshots } from '@/lib/server/pulse-sources'
import { cacheRefreshMs } from '@/lib/server/cache-settings'

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getRequestI18n()
  return { title: `${t('Protection Pulse')} | Open Backup UI` }
}
export const dynamic = 'force-dynamic'

export default async function OverviewPage() {
  const [{vbr,vbm}, initial] = await Promise.all([pulseSources(), readInitialPulseSnapshots()])
  return <ProtectionOverview key={JSON.stringify([vbr, vbm])} vbr={vbr} vbm={vbm} initial={initial} refreshMs={cacheRefreshMs()}/>
}
