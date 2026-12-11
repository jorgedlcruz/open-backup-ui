// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { configuredPublicOrigin, kioskHostRole, publicPathAllowed } from './lib/labs/sharing'
import { applicationOrigin } from './lib/server/request-origin'
import { viewerCookie, viewerRoute } from './lib/vbr-viewer/access.cjs'
import { consoleGate } from './lib/server/console-gate'
import { bindVbrApplication } from './lib/server/vbr-application-request'

export const config = { runtime: 'nodejs' }

function viewerHeaders(request: NextRequest, origin: URL) {
  const headers = new Headers({ host: origin.host, 'x-forwarded-proto': origin.protocol.slice(0, -1) })
  for (const key of ['accept', 'accept-language', 'content-type', 'content-length', 'origin', 'sec-fetch-site', 'if-none-match', 'if-modified-since']) {
    const value = request.headers.get(key)
    if (value !== null) headers.set(key, value)
  }
  const ticket = request.cookies.get('kiosk-view-access')?.value
  if (ticket && /^\d{13}\.[A-Za-z0-9_-]{43}$/.test(ticket)) headers.set('cookie', 'kiosk-view-access=' + ticket)
  return headers
}

export function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  let publicOrigin: string | null
  try { publicOrigin = configuredPublicOrigin(process.env.KIOSK_PUBLIC_ORIGIN) }
  catch { return new NextResponse('Invalid public kiosk origin configuration.', { status: 503 }) }
  let origin: URL
  try { origin = new URL(applicationOrigin(request)) }
  catch { return new NextResponse('Invalid request host.', { status: 400 }) }
  let applicationViewer
  try {applicationViewer = viewerRoute(origin, pathname, request.method, process.env.VBR_APPLICATION_VIEWER_ORIGIN)}
  catch {return new NextResponse('Invalid application viewer origin.', {status:503})}
  if (applicationViewer) {
    const privacy = {'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','X-Frame-Options':'DENY'}
    if (applicationViewer.deny) return new NextResponse('Not found', {status:404,headers:privacy})
    if (applicationViewer.redirect) return NextResponse.redirect(applicationViewer.redirect, {status:307,headers:privacy})
    const isolated = new Headers({host:origin.host,'x-forwarded-proto':origin.protocol.slice(0,-1),'x-pathname':pathname})
    for (const key of ['accept','accept-language','content-type','content-length','origin','sec-fetch-site','if-none-match']) {
      const value = request.headers.get(key)
      if (value !== null) isolated.set(key,value)
    }
    const session = request.cookies.get(viewerCookie)?.value
    if (session && /^[a-zA-Z0-9_-]{43}$/.test(session)) isolated.set('cookie',viewerCookie+'='+session)
    const response = NextResponse.next({request:{headers:isolated}})
    for(const [key,value] of Object.entries(privacy)) response.headers.set(key,value)
    return response
  }
  const role = kioskHostRole(origin.origin, publicOrigin, process.env.KIOSK_APP_URL)
  const shareRoute = pathname.startsWith('/share/kiosk/') || pathname.startsWith('/api/public/kiosks/')
  if (role === 'disabled' || (role === 'guest' && !publicPathAllowed(pathname, request.method)) || (role === 'private' && shareRoute)) {
    return new NextResponse('Not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
  }
  if (role !== 'guest') {
    const restricted=consoleGate(request,origin)
    if(restricted)return restricted
  }
  const headers = role === 'guest' ? viewerHeaders(request, origin) : new Headers(request.headers)
  if (role !== 'guest') {
    const denied = bindVbrApplication(request, headers)
    if (denied) return denied
  }
  headers.set('x-pathname', pathname)
  const response = NextResponse.next({ request: { headers } })
  if (shareRoute) {
    response.headers.set('Cache-Control', 'private, no-store')
    response.headers.set('Referrer-Policy', 'no-referrer')
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive')
    response.headers.set('X-Content-Type-Options', 'nosniff')
    response.headers.set('X-Frame-Options', 'DENY')
  }
  return response
}
