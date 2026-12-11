// Open Backup UI v1.5.0
import { NextRequest } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { readDeploymentInsights } from '@/lib/deployment-insights/cache'
import { deploymentView } from '@/lib/deployment-insights/presentation'
import { deploymentScope } from '@/lib/deployment-insights/scope'
import { deploymentLensPreview } from '@/lib/lens/previews'
import { rememberLensPreview } from '@/lib/server/lens-preview-cache'

export const dynamic='force-dynamic'
export function GET(request:NextRequest) {
  const query=request.nextUrl.searchParams
  return withVbrRead(request,async (raw,sourceName,_inventory,ctx)=>{
    const read=async(path:string)=>raw(path,await ctx.getRevision(),ctx.signal)
    const evidence=await readDeploymentInsights(ctx.cacheKey,sourceName,read,ctx.signal,{
      enrich:query.get('enrich')==='true',refresh:query.get('refresh')==='true',getRevision:ctx.getRevision,
    },ctx.vmDisks)
    if (query.get('view') !== 'insights') return evidence
    const scope = deploymentScope(query)
    const reply = deploymentView(evidence, ctx.sourceKey, request.headers.get('x-deployment-version'), scope)
    if (ctx.sourceId && reply.model && !scope.workload && !scope.job) {
      rememberLensPreview(ctx.cacheKey, 'deployment', deploymentLensPreview(reply.model))
    }
    return reply
  })
}
