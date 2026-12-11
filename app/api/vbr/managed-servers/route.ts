// Open Backup UI v1.5.0
import { NextRequest } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'
import { loadServerInventory } from '@/lib/managed-servers/load'

export const dynamic = 'force-dynamic'
export async function GET(request: NextRequest) {
  return withVbrRead(request, async (read, source, _browse, context) => {
    const web = context.canUseExplorer && await context.getRevision() === '1.3-rev3' ? context.getExplorer() : undefined
    const inventory = await loadServerInventory(read, source, new Date(), web?.send)
    return {...inventory, sourceKey: context.sourceKey}
  })
}
