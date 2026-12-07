// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { withViewer,viewerSessions } from '@/lib/server/vbr-viewer'
export const dynamic='force-dynamic'
export function GET(request:NextRequest) {
  return withViewer(request,async key=>{
    const query=request.nextUrl.searchParams
    return NextResponse.json(await viewerSessions.records(key,query.get('resource'),Number(query.get('offset')||0)))
  })
}
