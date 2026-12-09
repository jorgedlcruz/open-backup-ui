// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { refreshPulseSummary } from '@/lib/server/pulse-summary'
import { parseHistoryQuery } from '@/lib/overview/history'
import { readHistoryCache } from '@/lib/overview/history-cache'
import { loadVbrHistory } from '@/lib/overview/load-history'
import { loadHistoryDetailPage } from '@/lib/overview/load-history-detail-page'
import { pageVbrPulseHistory } from '@/lib/overview/vbr-history-pager'
import { resolveVbrHistoryEligibility } from '@/lib/overview/vbr-history-eligibility'
import { readVbrHistoryOwners } from '@/lib/overview/vbr-history-owners'
import { withVbrRead } from '@/lib/server/vbr-read'
import { TopologyRequestError } from '@/lib/topology/load'
import { validId } from '@/lib/investigation/model'

export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  const query = parseHistoryQuery(request.nextUrl.searchParams)
  if (!query) return NextResponse.json({error: 'Invalid protection history range or mode.'}, {status: 400})
  const {mode, days, day, asOf} = query
  const parent = request.nextUrl.searchParams.get('session')?.toLowerCase()
  if (parent !== undefined && (!validId(parent) || mode !== 'objects')) return NextResponse.json({error: 'Invalid parent session.'}, {status: 400})
  const summary = request.nextUrl.searchParams.get('summary') === 'true'
  const rawOffset = request.nextUrl.searchParams.get('offset')
  const offset = rawOffset === null ? null : Number(rawOffset)
  const rawOwner = request.nextUrl.searchParams.get('owner')
  const owner = rawOwner === null ? undefined : Number(rawOwner)
  if (rawOwner !== null && (offset === null || mode !== 'jobs' || !/^\d+$/.test(rawOwner) || !Number.isSafeInteger(owner) || (owner !== 0 && !asOf)))
    return NextResponse.json({error:'Invalid VBR job cursor.'}, {status:400})
  if (rawOffset !== null && (summary || !/^\d+$/.test(rawOffset) || !Number.isSafeInteger(offset) || (offset !== 0 && !asOf)))
    return NextResponse.json({error:'Invalid protection history page.'}, {status:400})
  if (summary && (parent || day || asOf)) return NextResponse.json({error: 'Select a full history period for the overview.'},{status:400})
  const refresh = request.nextUrl.searchParams.get('refresh') === 'true'
  return withVbrRead(request, (read, source, _inventory, context) => {
    const {getRevision,cacheKey,sourceId,signal}=context
    function historyRevision() {
      return getRevision().catch((error: unknown) => {
        if (error instanceof TopologyRequestError && error.status === 401) throw error
        // Read-only operators can have session access without serverInfo access.
        return '1.3-rev0' as const
      })
    }
    if (summary) {
      return refreshPulseSummary('vbr',cacheKey,read,async reader=>{
        const revision=await historyRevision()
        const native=(path:string)=>reader(path,revision)
        const batch=await pageVbrPulseHistory(cacheKey,mode,native,days,now=>resolveVbrHistoryEligibility(cacheKey,now,mode,
          ()=>readVbrHistoryOwners(reader,source,cacheKey,signal,revision,refresh,context),native))
        return {section:'history',key:`${mode}:${days}`,...batch}
      },sourceId && !refresh ? `${mode}:${days}` : undefined)
    }
    async function load(now: Date, reader=read) {
      const revision = await historyRevision()
      const observed=asOf ? new Date(asOf) : now
      const native=(path:string)=>reader(path,revision)
      const {eligibility,paging}=await resolveVbrHistoryEligibility(cacheKey,observed,mode,
        ()=>readVbrHistoryOwners(reader,source,cacheKey,signal,revision,refresh,context),native)
      if(paging?.hasMore || !eligibility.available) return {rows:[],complete:false,available:false,asOf:observed.toISOString(),
        warnings:paging?.hasMore ? [] : ['Some VBR workload-to-job links could not be verified. Only confirmed job runs are shown.'],
        ...(offset!==null ? {page:{ids:[],next:paging?.hasMore ? offset : null,preparing:paging?.hasMore}} : {})}
      if(!eligibility.jobIds.size || (mode==='objects' && !eligibility.parentIds?.size)) return {rows:[],complete:eligibility.complete,available:true,
        asOf:observed.toISOString(),warnings:eligibility.complete ? [] : ['Some VBR workload-to-job links could not be verified. Only confirmed job runs are shown.'],
        ...(offset!==null ? {page:{ids:[],next:null}} : {})}
      if (owner !== undefined && owner >= eligibility.jobIds.size) throw new TopologyRequestError('Invalid VBR job cursor.',400)
      if (offset !== null) return loadHistoryDetailPage(native,mode,days,observed,offset,parent,day,eligibility,owner)
      return loadVbrHistory(native,mode,days,observed,parent,day,eligibility)
    }
    const scope = JSON.stringify(['linked-jobs-v1',cacheKey,parent,day,asOf,offset,owner])
    const collect = (reader=read) => readHistoryCache('vbr', scope, mode, days, now=>load(now,reader), request.signal, refresh)
    return collect()
  })
}
