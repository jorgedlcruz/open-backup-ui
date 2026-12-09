// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { readBody } from '@/lib/server/kiosk-http'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { withVbrRead } from '@/lib/server/vbr-read'
import { selectedVbrWriteSource } from '@/lib/server/vbr-write-source'
import { TopologyRequestError } from '@/lib/topology/load'
import { analyzerRevision } from '@/lib/security-compliance/load'
import { reviewQuery } from '@/lib/security-compliance/config-backup'
import { controlAction, controlReceipt, prepareControl, reviewControl } from '@/lib/security-compliance/control'

export const dynamic = 'force-dynamic'
const applying = new Set<string>()
const fail = (error:string,status:number,uncertain=false) =>
  NextResponse.json({error,uncertain},{status,headers:{'Cache-Control':'private, no-store'}})
const changed = 'The selected backup server changed. Review the action again.'
const unconfirmed = 'VBR did not confirm the configuration change. Review the current settings.'

export function GET(request:NextRequest) {
  const query = reviewQuery.safeParse(Object.fromEntries(request.nextUrl.searchParams))
  if (!query.success) return fail('Invalid analyzer request.',400)
  return withVbrRead(request,async (read,_source,_browse,context)=>{
    if (context.sourceKey !== query.data.sourceKey) throw new TopologyRequestError(changed,409)
    return reviewControl(read,await analyzerRevision(context.getRevision),query.data.id)
  })
}

export async function POST(request:NextRequest) {
  if (!isSameApplicationOrigin(request)) return fail('Analyzer changes must originate from this application.',403)
  let raw:unknown
  try { raw = await readBody(request,8192) }
  catch (error) {
    const status = error instanceof Error && 'status' in error ? Number(error.status) : 400
    return fail('Invalid analyzer request.',[413,415].includes(status) ? status : 400)
  }
  const parsed = controlAction.safeParse(raw)
  if (!parsed.success) return fail('Check the analyzer settings and confirm the action.',400)
  const action = parsed.data
  let uncertain = false
  const result = await withVbrRead(request,async (read,_source,_browse,context)=>{
    if (context.sourceKey !== action.sourceKey) throw new TopologyRequestError(changed,409)
    if (applying.has(context.sourceKey)) throw new TopologyRequestError('The VBR setting changed. Review the current settings.',409)
    applying.add(context.sourceKey)
    try {
      const revision = await analyzerRevision(context.getRevision)
      const connection = await selectedVbrWriteSource(request,context.sourceKey)
      const operation = await prepareControl(read,revision,action)
      // Preserve the native operation and its session or approval receipt. Never replay a write.
      uncertain = true
      const response = await fetch(new URL(operation.path,connection.target),{
        method:'PUT',cache:'no-store',redirect:'error',
        signal:AbortSignal.any([context.signal,AbortSignal.timeout(45000)]),
        headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+connection.token,'x-api-version':revision},
        body:JSON.stringify(operation.body),
      })
      if (response.status >= 400 && response.status < 500) {
        uncertain = false
        throw new TopologyRequestError(response.status === 403 ? 'Your VBR account cannot perform this analyzer action.' :
          'VBR declined the analyzer action. Refresh the check and review your settings.',response.status)
      }
      const receipt = controlReceipt(operation.kind,response.status,await response.json())
      if (!receipt) throw new Error(unconfirmed)
      uncertain = false
      return receipt
    } finally { applying.delete(context.sourceKey) }
  })
  return uncertain ? fail(unconfirmed,502,true) : result
}
