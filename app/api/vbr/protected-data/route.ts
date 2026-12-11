// Open Backup UI v1.5.0
import { NextRequest } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { loadProtectedData, loadProtectedRecoveryTimes } from '@/lib/protected-data/load'
import { protectedDataCache } from '@/lib/protected-data/cache'
import { readVbrObjectInventory, readVbrPulseOverview } from '@/lib/overview/inventory-cache'
import { refreshPulseSummary, inventorySection } from '@/lib/server/pulse-summary'
import { withCloudMetadata } from '@/lib/protected-data/cloud-metadata'

export const dynamic='force-dynamic'
export async function GET(request:NextRequest) {
  const refresh = request.nextUrl.searchParams.get('refresh') === 'true'
  if(request.nextUrl.searchParams.get('view')==='overview')
    return withVbrRead(request, async (read, source, _inventory, context) => {
      const summary = request.nextUrl.searchParams.get('summary') === 'true'
      const load = (reader=read) => readVbrPulseOverview(reader, source, context.cacheKey, request.signal, summary || refresh, context)
      return summary ? refreshPulseSummary('vbr',context.cacheKey,read,async reader=>inventorySection(await load(reader)),context.sourceId && !refresh ? 'inventory' : undefined) : load()
    })
  const operations=request.nextUrl.searchParams.get('operations')==='true'
  return withVbrRead(request,(read,source,_inventory,context)=>operations
    ? protectedDataCache.read(context.cacheKey,async ()=>{
      const snapshot=await loadProtectedData(read,source)
      return withCloudMetadata(snapshot,context)
    },base=>loadProtectedRecoveryTimes(read,base),{
      recovery:request.nextUrl.searchParams.get('recoveryTimes')==='true',force:refresh,
    })
    : context.sourceId ? readVbrObjectInventory(read,source,context.cacheKey,context.signal,refresh)
      : loadProtectedData(read,source,false,new Date(),false))
}
