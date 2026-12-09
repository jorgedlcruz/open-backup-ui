// Open Backup UI v1.5.0
import { NextRequest } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { readDeploymentInsights } from '@/lib/deployment-insights/cache'
import { deploymentView } from '@/lib/deployment-insights/presentation'
import { deploymentScope } from '@/lib/deployment-insights/scope'

export const dynamic='force-dynamic'
export function GET(request:NextRequest) {
  const query=request.nextUrl.searchParams
  return withVbrRead(request,async (raw,sourceName,_inventory,ctx)=>{
    const read=async(path:string)=>raw(path,await ctx.getRevision(),ctx.signal)
    const evidence=await readDeploymentInsights(ctx.cacheKey,sourceName,read,ctx.signal,{
      enrich:query.get('enrich')==='true',refresh:query.get('refresh')==='true',getRevision:ctx.getRevision,
    },ctx.vmDisks)
    return query.get('view')==='insights'
      ? deploymentView(evidence,ctx.sourceKey,request.headers.get('x-deployment-version'),deploymentScope(query))
      : evidence
  })
}
