// Open Backup UI v1.5.0
import type { NextRequest } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { loadCatalog } from '@/lib/inventory-catalog/load'
import { catalogScope, inventoryCatalogCache } from '@/lib/inventory-catalog/cache'
import { readRegisteredServerTypes } from '@/lib/inventory-catalog/extension-catalog'
import { availableInventoryIcons } from '@/lib/inventory-catalog/native-icons'

export const dynamic='force-dynamic'
export async function GET(request:NextRequest) {
  return withVbrRead(request,async(read,source,_inventory,context)=>{
    const revision=await context.getRevision()
    const refresh=request.nextUrl.searchParams.get('refresh')==='1'
    const scope=catalogScope(context.cacheKey,context.explorerPrincipalKey,revision)
    const web=revision==='1.3-rev3' && context.canUseExplorer ? context.getExplorer() : undefined
    return inventoryCatalogCache.read(scope,web ? ()=>readRegisteredServerTypes(web.send) : undefined,async types=>{
      const [catalog,nativeIcons]=await Promise.all([
        loadCatalog(read,source,context.cacheKey,revision,context.signal,refresh,types,web),
        availableInventoryIcons(),
      ])
      return {...catalog,nativeIcons}
    },context.signal,refresh)
  })
}
