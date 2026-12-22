// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { getAzureWorkers } from '@/lib/vbazure/service'

export const dynamic = 'force-dynamic'
const headers = {'Cache-Control':'private, no-store'}

export async function GET(request: NextRequest) {
  try {
    const client = await azureClient()
    const report = await getAzureWorkers(client, request.nextUrl.searchParams.get('refresh') === '1')
    return NextResponse.json({source:{id:client.id, name:client.name}, ...report}, {headers})
  } catch (error) {
    if (error instanceof AzureSourceError) return NextResponse.json({error:error.message}, {status:error.status, headers})
    return NextResponse.json({error:'Could not read workers from the Azure appliance. Check the connection in Data Sources.'}, {status:502, headers})
  }
}
