// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { parseHistoryQuery } from '@/lib/overview/history'
import { readRecoveryEvidence } from '@/lib/overview/recovery-evidence-cache'
import { loadVbrRecoveryEvidence } from '@/lib/overview/vbr-recovery-evidence'
import { withVbrRead } from '@/lib/server/vbr-read'
import { TopologyRequestError } from '@/lib/topology/load'

export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const query = parseHistoryQuery(params)
  if (!query) return NextResponse.json({error: 'Invalid recovery evidence period.'}, {status: 400})
  const {days} = query
  return withVbrRead(request, (read, _source, _inventory, {cacheKey, getRevision, sourceId, sourceKey}) => {
    async function load(now: Date) {
      const revision = await getRevision().catch((error: unknown) => {
        if (error instanceof TopologyRequestError && error.status === 403) return '1.3-rev0' as const
        throw error
      })
      return loadVbrRecoveryEvidence((path, requested) => read(path, requested ?? revision), days, now, sourceKey)
    }
    // Validate an externally supplied bearer upstream on every request.
    if (!sourceId) return load(new Date())
    return readRecoveryEvidence('vbr', cacheKey, days, load, request.signal, params.get('refresh') === 'true')
  })
}
