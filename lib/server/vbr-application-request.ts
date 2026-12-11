// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { configStore } from './config-store'

// These browser routes read only the selected VBR source. VB365, ONE and the
// Settings connection editor keep their own independent credentials.
function vbrRequest(path: string) {
  return /^\/api\/(?:vbr|veeam)(?:\/|$)/.test(path) || path === '/api/labs/forecast' || path === '/api/ai/health-summary'
}

const readPosts = new Set(['/api/veeam/auth', '/api/veeam/inventory', '/api/veeam/inventory/lookup-by-objectid', '/api/ai/health-summary'])
const errorHeaders = { 'Cache-Control': 'private, no-store' }

export function bindVbrApplication(request: NextRequest, headers: Headers, operatorSourceId?: string) {
  const path = request.nextUrl.pathname
  if (!vbrRequest(path)) return
  let application
  try { application = configStore.getVbrApplicationSelection() }
  catch { return NextResponse.json({error:'The VBR source settings could not be read.'}, {status:503, headers:errorHeaders}) }
  if (!application) return
  const selection = operatorSourceId ?? request.cookies.get('veeam_source_id')?.value
  if (selection !== application.id && selection !== application.selector)
    return NextResponse.json({error:'Reconnect the selected VBR data source.'}, {status:401, headers:errorHeaders})
  if ((request.method !== 'GET' && request.method !== 'HEAD' && !(request.method === 'POST' && readPosts.has(path)))
    || /^\/api\/vbr\/restore(?:\/|$)/.test(path))
    return NextResponse.json({error:'Use the recovery actions available to this application in Recovery Center.'}, {status:403, headers:errorHeaders})

  // Legacy routes accept a bearer, chunked password-session cookie, or an
  // operator grant. Only the server-managed application grant is valid here.
  headers.delete('authorization')
  const keep = (headers.get('cookie') || '').split(';').map(pair => pair.trim()).filter(pair =>
    pair && !/^(?:veeam_source_id|veeam_vbr_token(?:_url|\.\d+)?|obui-vbr-registration-operator)=/.test(pair))
  keep.push('veeam_source_id=' + encodeURIComponent(application.selector), 'veeam_vbr_token_url=' + encodeURIComponent(application.origin))
  headers.set('cookie', keep.join('; '))
}
