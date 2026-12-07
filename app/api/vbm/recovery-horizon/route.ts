// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { parseHorizonDate } from '@/lib/overview/recovery-horizon'
import { readHorizonCache } from '@/lib/overview/recovery-horizon-cache'
import { loadVbmRecoveryHorizon } from '@/lib/overview/vbm-recovery-horizon'
import { withVbmRead } from '@/lib/server/vbm-read'

export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  const cutoff = parseHorizonDate(request.nextUrl.searchParams.get('date'))
  if (!cutoff) return NextResponse.json({ error: 'Invalid recovery date.' }, { status: 400 })
  return withVbmRead(request, (read, _source, {cacheKey, managedSession}) => {
    const load = () => loadVbmRecoveryHorizon(read, cutoff.through)
    return managedSession ? readHorizonCache('vbm', cacheKey, cutoff.date, load, request.signal) : load()
  })
}
