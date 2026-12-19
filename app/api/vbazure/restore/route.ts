// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { getAzureRecoveryStatus, recoveryRequest, runAzureRecovery } from '@/lib/server/azure-recovery'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { AzureRestoreError } from '@/lib/vbazure/restore-spec'
import { VbrRecoveryError as RecoveryError } from '@/lib/recovery/error'

export const dynamic='force-dynamic'
function json(data:unknown,status=200) {
  return NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}})
}
function failure(error: unknown) {
  if (error instanceof RecoveryError) return json({error:error.message,uncertain:error.uncertain},error.status)
  if (error instanceof AzureSourceError) return json({error:error.message},error.status)
  if (error instanceof AzureRestoreError) return json({error:error.message},400)
  return json({error:'The Azure appliance could not verify the request. Check the connection and recovery permissions.'},502)
}

export async function GET(request:NextRequest) {
  try {
    const client=await azureClient()
    if(request.nextUrl.searchParams.get('source')!==client.id) return json({error:'Select the original appliance to view this session.'},409)
    return json(await getAzureRecoveryStatus(client,request.nextUrl.searchParams.get('session') || ''))
  } catch(error) {return failure(error)}
}

export async function POST(request:NextRequest) {
  if (!request.headers.get('origin') || !isSameApplicationOrigin(request)) return json({error:'Open recovery in this application.'},403)
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) return json({error:'Use JSON for recovery requests.'},415)
  try {
    const input=recoveryRequest.safeParse(await request.json().catch(()=>null))
    if (!input.success) return json({error:'Check the selected point, recovery options and confirmation.'},400)
    return json(await runAzureRecovery(await azureClient(),input.data),input.data.step==='submit'?202:200)
  } catch(error) {return failure(error)}
}
