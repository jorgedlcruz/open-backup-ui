// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { refreshPulseSummary, missedSection } from '@/lib/server/pulse-summary'
import { readVbrPulseInventory } from '@/lib/overview/inventory-cache'
import { loadVbrWorkloads, protectedVbrWorkloads } from '@/lib/overview/vbr-workloads'
import { vbrLabels } from '@/lib/overview/pulse-filters'
import { vbrWorkloadDetails } from '@/lib/overview/workload-cache'

export const dynamic='force-dynamic'
export function GET(request:NextRequest) {
  const summary=request.nextUrl.searchParams.get('summary')==='true'
  const refresh=summary || request.nextUrl.searchParams.get('refresh')==='true'
  const protectedOnly=request.nextUrl.searchParams.get('coverage')==='protected'
  const category=request.nextUrl.searchParams.get('category')
  if (protectedOnly && (summary || category!==null && !Object.hasOwn(vbrLabels,category)))
    return NextResponse.json({error:'Invalid protected workload selection.'},{status:400})
  return withVbrRead(request,async (read,source,_inventory,context)=>{
    const {cacheKey}=context
    if (protectedOnly) {
      const snapshot=await readVbrPulseInventory(read,source,cacheKey,context.signal,refresh,context)
      return protectedVbrWorkloads(snapshot,category ?? undefined)
    }
    const load=(reader=read)=>vbrWorkloadDetails(cacheKey,reader,async(checked,retrySoon)=>{
      const snapshot=await readVbrPulseInventory(checked,source,cacheKey,request.signal,refresh,context)
      if (!snapshot.objectsComplete || snapshot.previousInventoryAt) retrySoon()
      return loadVbrWorkloads(checked,source,new Date(),snapshot)
    },request.signal,refresh)
    if (!summary) return load()
    return refreshPulseSummary('vbr',cacheKey,read,async reader=>{
      const detail=await load(reader)
      if (detail.stale) throw new Error('Fresh VBR workload details are unavailable.')
      return missedSection(detail)
    },context.sourceId && request.nextUrl.searchParams.get('refresh')!=='true' ? 'missed' : undefined)
  })
}
