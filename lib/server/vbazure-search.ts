// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError } from './vbazure'
import { azureRead } from '../vbazure/service'
import { loadAzureSearch } from '../search/azure'
import { searchCache } from '../search/cache'
import type { SearchIndex, SearchResponse, PreviewResponse } from '../search/model'

export function searchJson(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } })
}

export async function withAzureSearch(request: NextRequest, resolve: (index: SearchIndex) => SearchResponse | PreviewResponse | undefined) {
  try {
    const client = await azureClient()
    // The query may change while the inventory is loading. Give this shared
    // read its own deadline so later queries can reuse the in-flight work.
    const signal = AbortSignal.timeout(20_000)
    const index = await searchCache.read('vbazure:spotlight:' + client.scope,
      () => loadAzureSearch(azureRead(client, signal), client.name), signal, request.nextUrl.searchParams.get('refresh') === '1')
    const data = resolve(index)
    return data ? searchJson(data) : searchJson({ error: 'This object is outside the current Azure inventory.' }, 404)
  } catch (error) {
    if (error instanceof AzureSourceError) return searchJson({ error: error.message }, error.status)
    return searchJson({ error: 'Azure appliance inventory is unavailable. Check the connection and account permissions.' }, 502)
  }
}
