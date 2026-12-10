// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { loadOperations } from '@/lib/operations/load'
import { recordCapacity } from '@/lib/server/capacity-history'
import { lensPreviews } from '@/lib/lens/previews'
import { rememberLensPreview } from '@/lib/server/lens-preview-cache'

export const dynamic = 'force-dynamic'
export async function GET(request: NextRequest) {
  const range = request.nextUrl.searchParams.get('range') || '24h'
  if (range !== '24h' && range !== '7d' && range !== '30d') {
    return NextResponse.json({ error: 'Choose a 24h, 7d or 30d history window.' }, { status: 400 })
  }
  return withVbrRead(request, async (read, sourceName, _inventory, context) => {
    const snapshot = await loadOperations(read, sourceName, range)
    if (context.sourceId) rememberLensPreview(context.cacheKey, 'health', {
      asOf: snapshot.fetchedAt, range, data: lensPreviews(snapshot)!,
    })
    try { await recordCapacity(context.cacheKey, snapshot.repositories.data) }
    catch { snapshot.warnings.push('Capacity history recording is unavailable; current repository readings are unaffected.') }
    return snapshot
  })
}
