// Open Backup UI v1.4.0
import type { NextRequest } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { loadCatalog } from '@/lib/inventory-catalog/load'
import type { CatalogResult } from '@/lib/inventory-catalog/model'
import { SearchCache } from '@/lib/search/cache'
import { cacheRefreshMs } from '@/lib/server/cache-settings'
import { availableInventoryIcons } from '@/lib/inventory-catalog/native-icons'

export const dynamic='force-dynamic'
const cache=new SearchCache<CatalogResult>(Date.now, 8, cacheRefreshMs)
export async function GET(request:NextRequest) {
  return withVbrRead(request,async(read,source,_inventory,context)=>{
    const revision=await context.getRevision()
    const refresh=request.nextUrl.searchParams.get('refresh')==='1'
    return cache.read(JSON.stringify([context.cacheKey,context.explorerPrincipalKey,revision]),async()=>{
      const [catalog,nativeIcons]=await Promise.all([
        loadCatalog(read,source,context.cacheKey,revision,context.signal,refresh,context.serverCredentials ? context.getExplorer() : undefined),
        availableInventoryIcons(),
      ])
      return {...catalog,nativeIcons}
    },context.signal,refresh)
  })
}
