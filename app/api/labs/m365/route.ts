// Open Backup UI v1.4.0
import { NextRequest } from 'next/server'
import { isM365Source } from '@/lib/labs/model'
import { loadM365Dataset } from '@/lib/labs/m365-data'
import { json } from '@/lib/server/kiosk-http'
import { withVbmRead } from '@/lib/server/vbm-read'

export const dynamic = 'force-dynamic'
export function GET(request: NextRequest) {
  const source = request.nextUrl.searchParams.get('source') ?? ''
  if (!isM365Source(source)) return json({ error: 'Select a Microsoft 365 widget source.' }, 400)
  if (!request.cookies.get('veeam_vb365_source_id')?.value) return json({ error: 'Select a saved Microsoft 365 connection first.' }, 400)
  return withVbmRead(request, read => loadM365Dataset(read, source))
}
