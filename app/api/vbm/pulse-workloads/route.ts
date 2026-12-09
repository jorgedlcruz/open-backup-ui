// Open Backup UI v1.5.0
import { NextRequest } from 'next/server'
import { withVbmRead } from '@/lib/server/vbm-read'
import { observeVbmWorkloads, missedSection } from '@/lib/server/pulse-summary'
import { loadVbmWorkloads } from '@/lib/overview/vbm-workloads'
import { vbmWorkloadDetails } from '@/lib/overview/workload-cache'

export const dynamic='force-dynamic'
export function GET(request:NextRequest) {
  const summary=request.nextUrl.searchParams.get('summary')==='true'
  const refresh=request.nextUrl.searchParams.get('refresh')==='true'
  return withVbmRead(request,async(read,_source,{cacheKey})=>{
    const {detail,retryAt}=await vbmWorkloadDetails(cacheKey,read,
      checked=>observeVbmWorkloads(cacheKey,checked,loadVbmWorkloads),request.signal,refresh)
    return summary ? {updatedAt:detail.asOf,value:missedSection(detail).value,retryAt} : detail
  })
}
