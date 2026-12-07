// Open Backup UI v1.4.0
import { NextRequest } from 'next/server'
import { withVbmRead } from '@/lib/server/vbm-read'
import { refreshPulseSummary, missedSection } from '@/lib/server/pulse-summary'
import { loadVbmWorkloads } from '@/lib/overview/vbm-workloads'
import { workloadCache } from '@/lib/overview/workload-cache'

export const dynamic='force-dynamic'
export function GET(request:NextRequest) {
  const summary=request.nextUrl.searchParams.get('summary')==='true'
  const refresh=summary || request.nextUrl.searchParams.get('refresh')==='true'
  return withVbmRead(request,(read,_source,{cacheKey,managedSession})=>{
    const load=(reader=read)=>workloadCache.read('vbm:'+cacheKey,()=>loadVbmWorkloads(reader),request.signal,refresh)
    return summary ? refreshPulseSummary('vbm',cacheKey,read,async reader=>missedSection(await load(reader)),managedSession && request.nextUrl.searchParams.get('refresh')!=='true' ? 'missed' : undefined) : load()
  })
}
