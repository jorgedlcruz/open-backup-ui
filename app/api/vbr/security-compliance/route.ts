// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { readBody } from '@/lib/server/kiosk-http'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { selectedVbrWriteSource } from '@/lib/server/vbr-write-source'
import { TopologyRequestError } from '@/lib/topology/load'
import { actionSchema, runSchema } from '@/lib/security-compliance/model'
import { analyzerRevision, loadCompliance, prepareAction } from '@/lib/security-compliance/load'
import type { VbrRevision } from '@/lib/vbr/revision'

export const dynamic = 'force-dynamic'
const headers = {'Cache-Control':'private, no-store'}
const fail = (error: string, status: number, uncertain = false) => NextResponse.json({error, uncertain},{status,headers})

export function GET(request: NextRequest) {
  return withVbrRead(request, async (read,source,_browse,context) =>
    loadCompliance(read, await analyzerRevision(context.getRevision), source, context.sourceKey))
}

export async function POST(request: NextRequest) {
  if (!isSameApplicationOrigin(request)) return fail('Analyzer changes must originate from this application.',403)
  let raw: unknown
  try { raw = await readBody(request,8192) }
  catch (error) {
    const code = error instanceof Error && 'status' in error ? Number(error.status):400
    return fail('Invalid analyzer request.',[413,415].includes(code)?code:400)
  }
  const validated = actionSchema.safeParse(raw)
  if (!validated.success) return fail('Check the analyzer settings and confirm the action.',400)
  const action = validated.data
  type Operation = {request:Awaited<ReturnType<typeof prepareAction>>; revision:VbrRevision}
  let op: Operation | undefined
  const checked = await withVbrRead(request,async (read,_source,_browse,context) => {
    if (context.sourceKey !== action.sourceKey) throw new TopologyRequestError('The selected backup server changed. Review the action again.',409)
    const revision = await analyzerRevision(context.getRevision)
    op = {request:await prepareAction(read,revision,action),revision}
    return {reviewed:true}
  })
  if (!checked.ok || !op) return checked
  let connection
  try { connection = await selectedVbrWriteSource(request,action.sourceKey) }
  catch (error) { return error instanceof TopologyRequestError ? fail(error.message,error.status) : fail('Could not connect to VBR.',502) }
  const uncertain = () => fail('VBR did not confirm the operation. Refresh the analyzer before trying again.',502,true)
  try {
    // Never replay an action after a timeout or an unconfirmed upstream response.
    const response = await fetch(new URL(op.request.path,connection.target),{
      method:op.request.method,cache:'no-store',redirect:'error',
      signal:AbortSignal.any([request.signal,AbortSignal.timeout(45000)]),
      headers:{Accept:'application/json','Content-Type':'application/json',Authorization:'Bearer '+connection.token,'x-api-version':op.revision},
      body: op.request.body === undefined ? undefined : JSON.stringify(op.request.body),
    })
    if (response.status === 403) return fail('Your VBR account cannot perform this analyzer action.',403)
    if (response.status >= 400 && response.status < 500) return fail('VBR declined the analyzer action. Refresh the check and review your settings.',response.status)
    if (action.action === 'analyze') {
      if (response.status !== 201) return uncertain()
      return NextResponse.json({sessionId:runSchema.parse(await response.json()).id},{status:201,headers})
    }
    if (response.status !== 200) return uncertain()
    return NextResponse.json({updated:true},{headers})
  } catch { return uncertain() }
}
