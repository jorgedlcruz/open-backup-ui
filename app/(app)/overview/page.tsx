// Open Backup UI v1.5.0
import type { Metadata } from 'next'
import { ProtectionOverview } from '@/components/overview/protection-overview'
import { pulseSources, readInitialPulseSnapshots } from '@/lib/server/pulse-sources'
import { cacheRefreshMs } from '@/lib/server/cache-settings'

export const metadata: Metadata = { title: 'Protection Pulse | Open Backup UI' }
export const dynamic = 'force-dynamic'

export default async function OverviewPage() {
  const [{vbr,vbm}, initial] = await Promise.all([pulseSources(), readInitialPulseSnapshots()])
  return <ProtectionOverview key={JSON.stringify([vbr, vbm])} vbr={vbr} vbm={vbm} initial={initial} refreshMs={cacheRefreshMs()}/>
}
