// Open Backup UI v1.5.0
import { NextRequest } from 'next/server'
import { withVbmRead } from '@/lib/server/vbm-read'
import { readSavedPulse } from '@/lib/server/pulse-summary'

export const dynamic='force-dynamic'
export function GET(request:NextRequest) {
  return withVbmRead(request,async(read,_source,{cacheKey,managedSession})=>{
    if (!managedSession) await read('/v8/Jobs?limit=1')
    return readSavedPulse('vbm',cacheKey)
  })
}
