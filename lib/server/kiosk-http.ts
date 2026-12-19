// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { configStore, type VBRSource } from './config-store'
import { azureSelection } from '../data-sources/model'
import { isAzureSource, isM365Source } from '../labs/model'
import { applicationOrigin, isSecureApplicationRequest } from './request-origin'
import { configuredPublicOrigin, kioskHostRole, kioskOriginForEditor, type SharedLink } from '../labs/sharing'
import { ShareError, sourceBinding, validToken, type PublicationSources, type PublishInput, type ShareRecord } from './kiosk-shares'

export const OWNER_COOKIE = 'kiosk-share-owner'
export const ACCESS_COOKIE = 'kiosk-view-access'
export const privateHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff' }
export function json(value: unknown, status = 200) { return NextResponse.json(value, { status, headers: privateHeaders }) }
export function failure(error: unknown) { return json({ error: error instanceof ShareError ? error.message : 'Sharing is unavailable. Please retry.' }, error instanceof ShareError ? error.status : 503) }
export function sameOrigin(request: NextRequest) {
  if (request.headers.get('origin') !== applicationOrigin(request) || request.headers.get('sec-fetch-site') === 'cross-site') throw new ShareError('Use the application to make this request.', 403)
}
export function managedSource(request: NextRequest) {
  const origin = applicationOrigin(request)
  const configured = configuredPublicOrigin(process.env.KIOSK_PUBLIC_ORIGIN)
  if (kioskHostRole(origin, configured, process.env.KIOSK_APP_URL) !== 'private') throw new ShareError('Not found.', 404)
  if (!kioskOriginForEditor(origin, configured)) throw new ShareError('Set KIOSK_PUBLIC_ORIGIN to the guest hostname on the UI port to share this board.', 409)
  const id = request.cookies.get('veeam_source_id')?.value
  const source = id ? configStore.getById(id) : undefined
  if (source?.platform === 'vbr' && source.password) return source
  const m365 = selectedM365Source(request)
  if (m365) return m365
  const azure = selectedAzureSource(request)
  if (azure) return azure
  throw new ShareError('Choose a saved VBR, Microsoft 365 or Microsoft Azure connection.')
}
export function ownerCookie(request: NextRequest) {
  const owner = request.cookies.get(OWNER_COOKIE)?.value ?? ''
  return validToken(owner) ? owner : null
}
function selectedM365Source(request: NextRequest) {
  const id = request.cookies.get('veeam_vb365_source_id')?.value
  const source = id ? configStore.getById(id, false) : null
  return source?.platform === 'vb365' && source.hasCredentials ? source : null
}
export function m365SourceInfo(request: NextRequest) {
  const source = selectedM365Source(request)
  return source ? { id: source.id, name: source.name?.trim() || source.host } : null
}
function selectedAzureSource(request: NextRequest) {
  const id = azureSelection(request.cookies, configStore.getAll())
  const source = id ? configStore.getById(id, false) : null
  return source?.platform === 'vbazure' && source.hasCredentials ? source : null
}
export function azureSourceInfo(request: NextRequest) {
  const source = selectedAzureSource(request)
  return source ? { id: source.id, name: source.name?.trim() || source.host } : null
}
export function publicationSources(request: NextRequest, primary: VBRSource, input: PublishInput): PublicationSources {
  if (primary.platform !== 'vbr' && primary.platform !== 'vb365' && primary.platform !== 'vbazure') throw new ShareError('Choose a saved VBR, Microsoft 365 or Microsoft Azure connection.')
  const connection: PublicationSources = { id: primary.id, binding: sourceBinding(primary), platform: primary.platform }
  if (input.board.widgets.some(widget => isM365Source(widget.source))) {
    const m365 = selectedM365Source(request)
    if (!m365 || input.m365SourceId !== m365.id) throw new ShareError('Confirm the selected Microsoft 365 connection before sharing.')
    if (primary.platform !== 'vb365') connection.m365 = { id: m365.id, binding: sourceBinding(m365) }
  }
  if (input.board.widgets.some(widget => isAzureSource(widget.source))) {
    const azure = selectedAzureSource(request)
    if (!azure || input.azureSourceId !== azure.id) throw new ShareError('Confirm the selected Microsoft Azure connection before sharing.')
    if (primary.platform !== 'vbazure') connection.azure = { id: azure.id, binding: sourceBinding(azure) }
  }
  return connection
}
export function cookieOptions(request: NextRequest, path = '/api/labs/shares', maxAge = 31536000) {
  return { httpOnly: true, secure: isSecureApplicationRequest(request), sameSite: 'strict' as const, path, maxAge }
}
export function linkInfo(record: ShareRecord, request: NextRequest): SharedLink {
  const origin = kioskOriginForEditor(applicationOrigin(request), configuredPublicOrigin(process.env.KIOSK_PUBLIC_ORIGIN))
  if (!origin) throw new ShareError('Configure the guest hostname before sharing.', 409)
  return { id: record.id, name: record.board.name, protected: !!record.password, updatedAt: record.updatedAt, url: `${origin}/share/kiosk/${record.id}` }
}
export async function readBody(request: NextRequest, max = 500000) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new ShareError('Use a JSON request.', 415)
  if (Number(request.headers.get('content-length')) > max) throw new ShareError('Request is too large.', 413)
  const reader = request.body?.getReader()
  if (!reader) throw new ShareError('Request body is required.')
  const chunks: Uint8Array[] = []; let size = 0
  try {
    while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > max) { await reader.cancel(); throw new ShareError('Request is too large.', 413) } chunks.push(value) }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw new ShareError('Invalid JSON request.') }
  } finally { reader.releaseLock() }
}
