// Open Backup UI v1.4.0
import type { NextRequest } from 'next/server'
import { withVbrRead } from '@/lib/server/vbr-read'

export const dynamic = 'force-dynamic'

export function GET(request: NextRequest) {
  return withVbrRead(request, async (_read, _source, _browse, context) => ({
    revision: await context.getRevision(),
  }))
}
