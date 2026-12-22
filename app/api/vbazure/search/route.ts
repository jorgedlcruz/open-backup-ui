// Open Backup UI v1.6.0
import { NextRequest } from 'next/server'
import { searchJson, withAzureSearch } from '@/lib/server/vbazure-search'
import { searchIndex, searchScopes, type SearchScope } from '@/lib/search/model'

export const dynamic = 'force-dynamic'
export async function GET(request: NextRequest) {
  const query = (request.nextUrl.searchParams.get('q') || '').trim()
  const scope = request.nextUrl.searchParams.get('scope') || 'all'
  if (!searchScopes.includes(scope as SearchScope)) return searchJson({ error: 'Invalid search type.' }, 400)
  if (query.length < 2 || query.length > 200) return searchJson({ error: 'Enter between 2 and 200 characters.' }, 400)
  if (scope !== 'all' && scope !== 'workloads') return searchJson({ results: [], total: 0, warnings: [], fetchedAt: '' })
  return withAzureSearch(request, index => searchIndex(index, query, 20, scope))
}
