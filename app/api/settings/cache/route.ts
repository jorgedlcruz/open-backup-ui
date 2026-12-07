// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { cacheSettingsSchema } from '@/lib/cache/settings'
import { cacheSettingsStore } from '@/lib/server/cache-settings'
import { readBody } from '@/lib/server/kiosk-http'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store' }
const failure = (error: string, status: number) => NextResponse.json({ error }, { status, headers })

export function GET() {
  try { return NextResponse.json(cacheSettingsStore.read(), { headers }) }
  catch { return failure('Could not read the cache settings.', 500) }
}

export async function PUT(request: NextRequest) {
  if (!isSameApplicationOrigin(request) || request.headers.get('sec-fetch-site') === 'cross-site') {
    return failure('Cache settings must be changed from this application.', 403)
  }
  let body: unknown
  try { body = await readBody(request, 1024) }
  catch (error) {
    const status = error instanceof Error && 'status' in error ? Number(error.status) : 400
    return failure('Enter a whole number between 1 and 1,440 minutes.', [413, 415].includes(status) ? status : 400)
  }
  const parsed = cacheSettingsSchema.safeParse(body)
  if (!parsed.success) return failure('Enter a whole number between 1 and 1,440 minutes.', 400)
  try { return NextResponse.json(await cacheSettingsStore.save(parsed.data), { headers }) }
  catch { return failure('Could not save the cache settings.', 500) }
}
