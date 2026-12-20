// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { downloadFiles, downloadRequest, redeemDownload } from '@/lib/server/azure-file-download'

export const dynamic='force-dynamic'
function json(body:unknown,status=200) {
  return NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
}

export async function POST(request:NextRequest):Promise<Response> {
  if (!request.headers.get('origin') || !isSameApplicationOrigin(request)) return json({error:'Open recovery in this application.'},403)
  const type=request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (type!=='application/json' && type!=='application/x-www-form-urlencoded') return json({error:'Choose files from your cart.'},415)
  try {
    const client=await azureClient()
    if (type==='application/x-www-form-urlencoded') {
      const fields=new URLSearchParams(await request.text())
      if (fields.size!==1 || !fields.has('ticket')) return json({error:'Invalid download request.'},400)
      const download=await downloadFiles(client,redeemDownload(client,fields.get('ticket')!),request.signal)
      if (!(download instanceof Response)) throw new AzureSourceError('Download request was not redeemed.',409)
      return download
    }
    const input=downloadRequest.safeParse(await request.json().catch(()=>null))
    if (!input.success) return json({error:'Select up to 100 files and folders from the current session.'},400)
    const result=await downloadFiles(client,input.data,request.signal)
    return result instanceof Response ? result : json(result)
  } catch (error) {
    if (error instanceof AzureSourceError) return json({error:error.message},error.status)
    return json({error:'The Azure worker could not deliver the selected files. Check the recovery session.'},502)
  }
}
