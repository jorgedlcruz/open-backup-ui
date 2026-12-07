// Open Backup UI v1.4.0
import { NextRequest,NextResponse } from 'next/server'
import { withVbmRead } from '@/lib/server/vbm-read'
import { loadInventoryOverview } from '@/lib/vbm-protected/load'
import { readProtectedDetail,readProtectedInventory } from '@/lib/vbm-protected/cache'
import { refreshPulseSummary, inventorySection } from '@/lib/server/pulse-summary'
import { inventoryCache } from '@/lib/overview/inventory-cache'
import { opaqueId,objectType } from '@/lib/vbm-protected/model'
export const dynamic='force-dynamic'
export async function GET(request:NextRequest) {
  const id=request.nextUrl.searchParams.get('id'),type=request.nextUrl.searchParams.get('type')
  const refresh=request.nextUrl.searchParams.get('refresh')==='true'
  if(id!==null || type!==null) {
    const parsedId=opaqueId.safeParse(id),parsedType=objectType.safeParse(type)
    if(!parsedId.success || !parsedType.success)return NextResponse.json({error:'A valid object ID and type are required.'},{status:400})
    const query=request.nextUrl.searchParams,point=query.get('point'),at=Date.parse(query.get('at') || '')
    if(point!==null && (!opaqueId.safeParse(point).success || !Number.isFinite(at) || at<0 || at>Date.now()))return NextResponse.json({error:'Invalid restore-point selection.'},{status:400})
    const focus=point ? {pointId:point,at,organizationId:query.get('organizationId') || undefined,repositoryId:query.get('repositoryId') || undefined}:undefined
    return withVbmRead(request,(read,source,{cacheKey,managedSession})=>readProtectedDetail(read,source,cacheKey,parsedType.data,parsedId.data,request.signal,refresh || !managedSession,focus))
  }
  if(request.nextUrl.searchParams.get('view')==='overview')
    return withVbmRead(request,(read,_source,{cacheKey,managedSession})=>{
      const summary = request.nextUrl.searchParams.get('summary') === 'true'
      const load = (reader=read) => inventoryCache.read('vbm:'+cacheKey,()=>loadInventoryOverview(reader),request.signal,summary || refresh)
      return summary ? refreshPulseSummary('vbm',cacheKey,read,async reader=>inventorySection(await load(reader)),managedSession && !refresh ? 'inventory' : undefined) : load()
    })
  return withVbmRead(request,(read,source,{cacheKey,managedSession})=>readProtectedInventory(read,source,cacheKey,request.signal,refresh || !managedSession))
}
