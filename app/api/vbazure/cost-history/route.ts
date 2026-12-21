// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { captureAzureCosts, historyEnabled, historyStore } from '@/lib/server/azure-cost-collector'
import type { AzureCostHistory } from '@/lib/vbazure/cost-history'

export const dynamic = 'force-dynamic'

function json(value: unknown, status = 200) {
  return NextResponse.json(value, {status, headers: {'Cache-Control':'private, no-store'}})
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const days = Number(params.get('days') ?? 30)
  if (![7, 30, 90, 365].includes(days)) return json({error:'Select 7, 30, 90 or 365 days.'}, 400)
  try {
    const client = await azureClient()
    const source = {id: client.id, name: client.name}
    const warnings: string[] = []
    if (!historyEnabled()) warnings.push('Daily collection is disabled on this server.')
    else {
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        const state = await Promise.race([
          captureAzureCosts(client, params.get('refresh') === '1'),
          new Promise<'busy'>(resolve => { timeout = setTimeout(() => resolve('busy'), 18_000) }),
        ])
        if (state === 'busy') return json({pending:true}, 202)
        if (state === 'failed') warnings.push('Today’s prediction is unavailable. The collector will retry.')
        if (state === 'empty') warnings.push('No enabled policies returned a priced resource today.')
      } catch {
        warnings.push('The daily prediction could not be saved. Check data directory access.')
      } finally { clearTimeout(timeout) }
    }
    const { snapshots, unreadable } = await historyStore.list(client.historyScope, days)
    if (unreadable) warnings.push('Some saved observations could not be read and have been omitted.')
    if ((await azureClient(client.id)).scope !== client.scope) return json({error:'Azure connection changed. Refresh this view.'},409)
    const response: AzureCostHistory = {
      source, asOf: new Date().toISOString(), days, snapshots, warning: warnings.join(' ') || undefined,
      warnings: warnings.length ? warnings : undefined,
    }
    return json(response)
  } catch (error) {
    if (error instanceof AzureSourceError) return json({error:error.message}, error.status)
    return json({error:'Could not read the saved Azure cost history.'}, 503)
  }
}
