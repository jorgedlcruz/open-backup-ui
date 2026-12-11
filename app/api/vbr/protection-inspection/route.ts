// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { TopologyRequestError } from '@/lib/topology/load'
import { readInspection } from '@/lib/protection-inspection/cache'
import { parseInspectionQuery } from '@/lib/protection-inspection/query'
import { selectInspection } from '@/lib/protection-inspection/model'
import { inspectionMcpEvidence, inspectionMcpSummary } from '@/lib/protection-inspection/mcp'
import { inspectionLensPreview } from '@/lib/lens/previews'
import { rememberLensPreview } from '@/lib/server/lens-preview-cache'

export const dynamic = 'force-dynamic'
export function GET(request: NextRequest) {
  const query = parseInspectionQuery(request.nextUrl.searchParams)
  if (!query) return NextResponse.json({ error: 'Invalid inspection filters, window or pagination.' },
    { status: 400, headers: { 'Cache-Control': 'private, no-store' } })
  return withVbrRead(request, async (read, source, _inventory, context) => {
    const revision = await context.getRevision().catch((error: unknown) => {
      if (error instanceof TopologyRequestError && error.status === 403) return '1.3-rev0' as const
      throw error
    })
    // A caller-supplied bearer can expire or be revoked independently of our cache.
    if (!context.sourceId) {
      const probe = query.mode === 'points' ? 'backupObjects' : query.mode === 'tasks' ? 'taskSessions' : 'sessions'
      await read('/api/v1/' + probe + '?limit=1', revision, context.signal)
    }
    const snapshot = await readInspection(read, query.mode, query.days, {
      scope: context.cacheKey, source, revision, signal: context.signal, inventoryContext: context,
      refresh: query.refresh, rowId: query.filters.rowId,
    })
    const page = selectInspection(snapshot, query.filters, query.offset, query.limit)
    if (context.sourceId && !query.offset && !Object.keys(query.filters).length) {
      rememberLensPreview(context.cacheKey, query.mode === 'jobs' ? 'jobs' : 'protection', inspectionLensPreview(page))
    }
    if (query.format === 'summary') return inspectionMcpSummary(page)
    if (query.format === 'evidence') return inspectionMcpEvidence(page, query.eventOffset, query.eventLimit)
    return page
  })
}
