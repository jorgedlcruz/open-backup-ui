// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { AccessError } from '@/lib/server/azure-access'
import { ArmError } from '@/lib/server/azure-vm-arm'
import { azureSpend } from '@/lib/server/azure-spend'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store'}
export async function GET(request:NextRequest) {
  try {
    const client=await azureClient()
    if(client.id!==request.nextUrl.searchParams.get('source')) throw new AccessError('Select the original appliance.',409)
    const result=await azureSpend(client,request.nextUrl.searchParams.get('refresh')==='1')
    if ((await azureClient()).scope!==client.scope) throw new AccessError('The selected appliance changed.',409)
    return NextResponse.json(result,{headers})
  } catch(error) {
    if(error instanceof AzureSourceError || error instanceof AccessError)
      return NextResponse.json({error:error.message},{status:error.status,headers})
    return NextResponse.json({error:error instanceof ArmError ? error.message :
      'Actual charges are unavailable or incomplete. Check Azure access and retry.'},{status:502,headers})
  }
}
