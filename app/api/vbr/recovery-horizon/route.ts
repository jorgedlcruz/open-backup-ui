// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { readVbrPulseInventory } from '@/lib/overview/inventory-cache'
import { parseHorizonDate } from '@/lib/overview/recovery-horizon'
import { readHorizonCache } from '@/lib/overview/recovery-horizon-cache'
import { loadVbrRecoveryHorizon } from '@/lib/overview/vbr-recovery-horizon'
import { withVbrRead } from '@/lib/server/vbr-read'

export const dynamic = 'force-dynamic'
export async function GET(request: NextRequest) {
  const cutoff = parseHorizonDate(request.nextUrl.searchParams.get('date'))
  if (!cutoff) return NextResponse.json({ error: 'Select a valid date on or before today.' },
    { status: 400, headers: { 'Cache-Control': 'private, no-store' } })
  return withVbrRead(request, (read, source, _inventory, context) =>
    readHorizonCache('vbr', context.cacheKey, cutoff.date, async () => {
      const budget = AbortSignal.timeout(45_000)
      const snapshot = await readVbrPulseInventory(read, source, context.cacheKey, context.signal, false, context)
      const revision = snapshot.apiRevision === '1.3-rev0' || snapshot.apiRevision === '1.3-rev2' ? snapshot.apiRevision : '1.3-rev1'
      return loadVbrRecoveryHorizon(snapshot, cutoff.through, path => read(path, revision, budget), context.signal, budget)
    }, context.signal))
}
