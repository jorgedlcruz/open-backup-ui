// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { fileRequest, runFileRequest } from '@/lib/server/azure-files'

export const dynamic='force-dynamic'
function json(body:unknown,status=200) {
  return NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
}

export async function POST(request:NextRequest) {
  if (!request.headers.get('origin') || !isSameApplicationOrigin(request)) return json({error:'Open recovery in this application.'},403)
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) return json({error:'Use JSON for recovery requests.'},415)
  const input=fileRequest.safeParse(await request.json().catch(()=>null))
  if (!input.success) return json({error:'Check the session, folder and page selection.'},400)
  try {
    return json(await runFileRequest(await azureClient(),input.data,request.signal))
  } catch (error) {
    if (error instanceof AzureSourceError) return json({error:error.message},error.status)
    return json({error:'The appliance did not confirm the request. Refresh the recovery session before trying again.'},502)
  }
}
