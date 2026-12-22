// Open Backup UI v1.6.0
import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'
import { isSameApplicationOrigin, isSecureApplicationRequest } from '@/lib/server/request-origin'
import { azureLensCookie, defaultAzureLens, isAzureLens } from '@/lib/vbazure/navigation'

export const dynamic = 'force-dynamic'
const headers = {'Cache-Control':'private, no-store'}

export async function GET() {
  const value = (await cookies()).get(azureLensCookie)?.value
  return NextResponse.json({defaultView:defaultAzureLens(value)}, {headers})
}

export async function PUT(request: NextRequest) {
  if (!isSameApplicationOrigin(request) || request.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({error:'Change your default Lens from this application.'}, {status:403, headers})
  }
  const raw = await request.text()
  let body: unknown
  try { if (raw.length <= 1000) body = JSON.parse(raw) } catch { /* Invalid choices share one response. */ }
  if (!body || typeof body !== 'object' || !('defaultView' in body) ||
      Object.keys(body).length !== 1 || !isAzureLens(body.defaultView)) {
    return NextResponse.json({error:'Choose a valid default Lens.'}, {status:400, headers})
  }
  const response = NextResponse.json({defaultView:body.defaultView}, {headers})
  response.cookies.set(azureLensCookie, body.defaultView, {
    httpOnly:true, sameSite:'lax', path:'/', maxAge:365*24*60*60, secure:isSecureApplicationRequest(request),
  })
  return response
}
