// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { fileRestoreRequest, runFileRestore } from '@/lib/server/azure-file-restore'
import { VbrRecoveryError as RecoveryError } from '@/lib/recovery/error'

export const dynamic='force-dynamic'
function json(body:unknown,status=200) {
  return NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
}

export async function POST(request:NextRequest) {
  if (!request.headers.get('origin') || !isSameApplicationOrigin(request)) return json({error:'Open recovery in this application.'},403)
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) return json({error:'Use JSON for recovery requests.'},415)
  const input=fileRestoreRequest.safeParse(await request.json().catch(()=>null))
  if (!input.success) return json({error:'Check the selected items, restore mode and confirmation.'},400)
  try {
    return json(await runFileRestore(await azureClient(),input.data),input.data.step==='submit'?202:200)
  } catch (error) {
    if (error instanceof RecoveryError) return json({error:error.message,uncertain:error.uncertain},error.status)
    if (error instanceof AzureSourceError) return json({error:error.message},error.status)
    return json({error:'Could not confirm the file recovery request. Check the session in Veeam.',uncertain:input.data.step==='submit'},502)
  }
}
