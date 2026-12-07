// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { selectedVbrWriteSource } from '@/lib/server/vbr-write-source'
import { readBody } from '@/lib/server/kiosk-http'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { TopologyRequestError } from '@/lib/topology/load'
import { analyzerRevision } from '@/lib/security-compliance/load'
import { applyPassword, passwordAction, passwordQuery, reviewPasswords } from '@/lib/security-compliance/passwords'

export const dynamic = 'force-dynamic'
const fail = (error:string,status:number,uncertain=false) => NextResponse.json({error,uncertain},{status,headers:{'Cache-Control':'private, no-store'}})
function checkSource(actual:string,expected:string) {
  if (actual !== expected) throw new TopologyRequestError('The selected backup server changed. Review the action again.',409)
}
export async function GET(request:NextRequest) {
  const input = passwordQuery.safeParse(Object.fromEntries(request.nextUrl.searchParams))
  if (!input.success) return fail('Invalid analyzer request.',400)
  return withVbrRead(request,async (read,_source,_browse,context)=>{
    checkSource(context.sourceKey,input.data.sourceKey)
    return reviewPasswords(read,await analyzerRevision(context.getRevision),input.data.id,context.sourceKey+'/'+context.cacheKey)
  })
}
export async function POST(request:NextRequest) {
  if (!isSameApplicationOrigin(request)) return fail('Analyzer changes must originate from this application.',403)
  let raw:unknown
  try {raw=await readBody(request,24576)}
  catch(error) {
    const status=error instanceof Error && 'status' in error ? Number(error.status) : 400
    return fail('Invalid analyzer request.',[413,415].includes(status) ? status : 400)
  }
  const parsed=passwordAction.safeParse(raw)
  if (!parsed.success) return fail('Check the analyzer settings and confirm the action.',400)
  const action=parsed.data
  let uncertain=false
  const response=await withVbrRead(request,async(read,_source,_browse,context)=>{
    checkSource(context.sourceKey,action.sourceKey)
    const revision=await analyzerRevision(context.getRevision)
    const connection=await selectedVbrWriteSource(request,action.sourceKey)
    await applyPassword(read,revision,action,context.sourceKey+'/'+context.cacheKey,async(path,body)=>{
      uncertain=true
      const result=await fetch(new URL(path,connection.target),{
        method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.any([context.signal,AbortSignal.timeout(45000)]),
        headers:{Authorization:'Bearer '+connection.token,'x-api-version':revision,'Content-Type':'application/json',Accept:'application/json'},
        body:JSON.stringify(body),
      })
      if (result.status >= 400 && result.status < 500) {
        uncertain=false
        throw new TopologyRequestError(result.status===403 ? 'Your VBR account cannot perform this analyzer action.' :
          'VBR declined the analyzer action. Refresh the check and review your settings.',result.status)
      }
      if (result.status !== 200) throw new Error('Unconfirmed response')
      uncertain=false
    })
    return {updated:true}
  })
  return uncertain ? fail('VBR did not confirm the password change. Verify the selected record before retrying.',502,true) : response
}
