// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { parseHistoryQuery } from '@/lib/overview/history'
import { readRecoveryEvidence } from '@/lib/overview/recovery-evidence-cache'
import { loadVbmRecoveryEvidence } from '@/lib/overview/vbm-recovery-evidence'
import { withVbmRead } from '@/lib/server/vbm-read'

export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const query = parseHistoryQuery(params)
  if (!query) return NextResponse.json({error: 'Invalid recovery evidence period.'}, {status: 400})
  return withVbmRead(request, (read, _source, {cacheKey, managedSession}) => {
    const load = (now: Date) => loadVbmRecoveryEvidence(read, query.days, cacheKey, now)
    if (!managedSession) return load(new Date())
    return readRecoveryEvidence('vbm', cacheKey, query.days, load, request.signal, params.get('refresh') === 'true')
  })
}
