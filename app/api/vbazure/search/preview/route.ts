// Open Backup UI v1.6.0
import { NextRequest } from 'next/server'
import { searchJson, withAzureSearch } from '@/lib/server/vbazure-search'
import { publicResult } from '@/lib/search/model'

export const dynamic = 'force-dynamic'
export async function GET(request: NextRequest) {
  const key = request.nextUrl.searchParams.get('key') || ''
  if (!key.startsWith('vbazure:object:') || key.length > 8192) return searchJson({ error: 'Invalid search selection.' }, 400)
  // Recent destinations store no URL. Resolve the key only within this source.
  return withAzureSearch(request, index => {
    const item = index.items.find(item => item.key === key)
    if (!item) return
    return { result: publicResult(item), complete: index.complete, warnings: index.warnings, fetchedAt: index.fetchedAt }
  })
}
