// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { azureRead, cached, type Pending } from '@/lib/vbazure/service'
import { collectWorkers, type WorkerReport } from '@/lib/vbazure/workers'

export const dynamic = 'force-dynamic'
const reports = new Map<string, Pending<{data: WorkerReport; asOf: string}>>()
const headers = {'Cache-Control':'private, no-store'}

export async function GET(request: NextRequest) {
  try {
    const client = await azureClient()
    const report = await cached(reports, client.scope, async () => {
      const data = await collectWorkers(azureRead(client))
      return {data, asOf:new Date().toISOString()}
    }, request.nextUrl.searchParams.get('refresh') === '1')
    return NextResponse.json({source:{id:client.id, name:client.name}, ...report}, {headers})
  } catch (error) {
    if (error instanceof AzureSourceError) return NextResponse.json({error:error.message}, {status:error.status, headers})
    return NextResponse.json({error:'Could not read workers from the Azure appliance. Check the connection in Data Sources.'}, {status:502, headers})
  }
}
