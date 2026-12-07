// Open Backup UI v1.4.0
import { NextRequest } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { TopologyRequestError } from '@/lib/topology/load'
import { readSavedPulse } from '@/lib/server/pulse-summary'

export const dynamic='force-dynamic'
export function GET(request:NextRequest) {
  return withVbrRead(request,async(read,_source,_inventory,{cacheKey,sourceId,getRevision})=>{
    // Opaque browser bearers have no local expiry record. Verify them at the
    // upstream API before releasing a durable snapshot for that bearer.
    if (!sourceId) {
      const revision=await getRevision().catch((error:unknown)=>{
        if (error instanceof TopologyRequestError && error.status===403) return '1.3-rev0' as const
        throw error
      })
      await read('/api/v1/sessions?limit=1',revision)
    }
    return readSavedPulse('vbr',cacheKey)
  })
}
