// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { refreshPulseSummary, historySection } from '@/lib/server/pulse-summary'
import { parseHistoryQuery } from '@/lib/overview/history'
import { readHistoryCache } from '@/lib/overview/history-cache'
import { loadVbmHistory } from '@/lib/overview/load-history'
import { withVbmRead } from '@/lib/server/vbm-read'

export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  const query = parseHistoryQuery(request.nextUrl.searchParams)
  if (!query) return NextResponse.json({error: 'Invalid protection history range or mode.'}, {status: 400})
  const summary = request.nextUrl.searchParams.get('summary') === 'true'
  if (summary && (query.day || query.asOf)) return NextResponse.json({error:'Select a full history period for the overview.'},{status:400})
  const refresh = summary || request.nextUrl.searchParams.get('refresh') === 'true'
  return withVbmRead(request, (read, _source, {cacheKey,managedSession}) => {
    const collect = (reader=read) => readHistoryCache('vbm', query.day || query.asOf ? JSON.stringify([cacheKey,query.day,query.asOf]) : cacheKey, query.mode, query.days,
      now => loadVbmHistory(reader, query.mode, query.days, query.asOf ? new Date(query.asOf) : now, query.day), request.signal, refresh)
    return summary ? refreshPulseSummary('vbm',cacheKey,read,async reader=>historySection(`${query.mode}:${query.days}`,await collect(reader)),managedSession && request.nextUrl.searchParams.get('refresh')!=='true' ? `${query.mode}:${query.days}` : undefined) : collect()
  })
}
