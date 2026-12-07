// Open Backup UI v1.4.0
import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'
import { ConsoleAuthError } from '@/lib/server/console-tickets'
import { requireVbrApplication } from '@/lib/server/selected-vbr-application'
import { readViewerPage, ViewerError } from '@/lib/vbr-viewer/connection'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store'}
export async function GET(request:NextRequest) {
  try {
    const jar=await cookies(), principal=await requireVbrApplication(jar), query=request.nextUrl.searchParams
    const data=await readViewerPage({id:principal.identity.sourceId,url:principal.target.origin},principal.token,
      query.get('resource'),Number(query.get('offset')||0),
      (url,init)=>fetch(url,{...init,cache:'no-store',redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(20000)])}),
      async()=>{if ((await requireVbrApplication(jar)).sessionId!==principal.sessionId) throw new ConsoleAuthError('The VBR source changed. Reopen the workflow.',409)},principal.revoke,true)
    return NextResponse.json(data,{headers})
  } catch(err){
    const expected=err instanceof ConsoleAuthError||err instanceof ViewerError
    return NextResponse.json({error:expected?err.message:'The console could not read this collection.'},{status:expected?err.status:502,headers})
  }
}
