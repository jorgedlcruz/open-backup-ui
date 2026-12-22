// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { getAzureInventory, getAzureCosts, azureRead, cachedAzureLensInputs } from '@/lib/vbazure/service'
import { azureLensPreviews } from '@/lib/vbazure/lens-previews'
import { collectAzureSession } from '@/lib/vbazure/collect-session'

export const dynamic = 'force-dynamic'

function json(value: unknown, status = 200) {
  return NextResponse.json(value, {status, headers: {'Cache-Control': 'private, no-store'}})
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const view = params.get('view') ?? 'inventory'
  const refresh = params.get('refresh') === '1'
  const days = params.get('days') ?? '30'
  if (!['inventory', 'tasks', 'costs', 'session', 'previews'].includes(view) || !['7','30'].includes(days)) {
    return json({error: 'Choose a valid Azure view and time window.'}, 400)
  }
  try {
    const client = await azureClient()
    const source = {id: client.id, name: client.name}
    if (view === 'previews') return json({source, data:azureLensPreviews(await cachedAzureLensInputs(client))})
    if (view === 'session') {
      const id = params.get('id') ?? ''
      if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)) return json({error:'Invalid session.'}, 400)
      return json({source, data: await collectAzureSession(azureRead(client), id)})
    }
    const pending = view === 'costs' ? getAzureCosts(client, refresh)
      : getAzureInventory(client, {history: view === 'tasks', days: days === '7' ? 7 : 30, refresh})
          .then(data => ({data, asOf: data.asOf}))
    // A cold 30-day task collection can outlive a reverse proxy's request timeout.
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const data = await Promise.race([pending, new Promise<null>(resolve => {
        timer = setTimeout(() => resolve(null), 20_000)
      })])
      if (!data) return json({source, pending: true}, 202)
      return json({source, ...data})
    } finally { clearTimeout(timer) }
  } catch (error) {
    if (error instanceof AzureSourceError) return json({error: error.message}, error.status)
    return json({error:'Could not read the Azure appliance. Check its connection in Data Sources.'}, 502)
  }
}
