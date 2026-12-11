// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { loadSessionInvestigation } from '@/lib/investigation/load'
import { validId } from '@/lib/investigation/model'
import { TopologyRequestError } from '@/lib/topology/load'

export const dynamic = 'force-dynamic'
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const id = (await params).id.toLowerCase()
  if (!validId(id)) return NextResponse.json({ error: 'Select a valid session.' }, { status: 400 })
  return withVbrRead(request, (read, source, _inventory, ctx) => {
    const expected = request.nextUrl.searchParams.get('sourceKey')
    if (expected && expected !== ctx.sourceKey) throw new TopologyRequestError('This session belongs to a different VBR source.', 409)
    return loadSessionInvestigation(read, source, id)
  })
}
