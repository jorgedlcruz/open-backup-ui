// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { cached, azureRead, getAzureSlaReport, type Pending } from '@/lib/vbazure/service'
import { readSlaInstances, type SlaInstance } from '@/lib/vbazure/sla'

export const dynamic = 'force-dynamic'

const results = new Map<string, Pending<SlaInstance[]>>()

function json(value: unknown, status = 200) {
  return NextResponse.json(value, {status, headers: {'Cache-Control':'private, no-store'}})
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams
  const days = query.get('days') ?? '7'
  if (days !== '7' && days !== '30') return json({error:'Choose 7 or 30 days.'}, 400)
  const schedule = query.get('schedule')
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const client = await azureClient()
    const pending = getAzureSlaReport(client, days === '7' ? 7 : 30, query.get('refresh') === '1')
    const report = await Promise.race([pending, new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), 20000)
    })])
    if (!report) return json({pending:true}, 202)
    if (schedule !== null) {
      // Only drill into a period actually returned by this appliance and scope.
      const row = report.schedules.find(item => item.id === schedule)
      const period = row?.periods.find(item => item.from === query.get('from') && item.to === query.get('to'))
      if (!row || !period) return json({error:'This reporting period is no longer available. Refresh SLA Radar.'}, 404)
      const detail = JSON.stringify([client.scope, days, report.asOf, row.id, period.from, period.to])
      const instances = await cached(results, detail, () => readSlaInstances(azureRead(client), row, period.from, period.to))
      return json({instances})
    }
    return json({data:report, source:{id:client.id, name:client.name}})
  } catch (error) {
    if (error instanceof AzureSourceError) return json({error:error.message}, error.status)
    return json({error:'Could not read SLA reports from the Azure appliance.'}, 502)
  } finally {
    clearTimeout(timer)
  }
}
