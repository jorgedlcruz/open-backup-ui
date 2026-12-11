// Open Backup UI v1.5.0
import { NextRequest } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { loadProxyInventory } from '@/lib/proxies/load'

export const dynamic = 'force-dynamic'
export async function GET(request: NextRequest) {
  return withVbrRead(request, async (read, source, _inventory, context) => ({
    ...await loadProxyInventory(read, source),
    sourceKey: context.sourceKey,
  }))
}
