// Open Backup UI v1.4.0
import type { NextRequest } from 'next/server'
import { configStore, vbrOrigin } from './config-store'
import { tokenManager } from './token-manager'

function httpOrigin(value?: string) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.origin
  } catch { /* An invalid configured endpoint cannot receive a bearer token. */ }
}

/** Resolve the upstream and its credential together, including on a 401 retry. */
export async function vbrProxyConnection(request: NextRequest, options: { sourceId?: string; useSavedToken?: boolean } = {}) {
  const selection = options.sourceId ?? request.cookies.get('veeam_source_id')?.value
  const application = configStore.getVbrApplicationSelection()
  const denied = { baseUrl: undefined, authorization: null, token: null, refresh: null }
  if (application && selection !== application.id && selection !== application.selector) {
    return { ...denied, baseUrl: application.origin }
  }
  const sourceId = application?.selector ?? selection
  const source = sourceId ? configStore.getById(sourceId, false) : configStore.getVbr()
  if (sourceId && source?.platform !== 'vbr') {
    const configured = configStore.getVbr()
    return { ...denied, baseUrl: configured ? vbrOrigin(configured) : undefined }
  }
  const envUrl = process.env.VEEAM_API_URL || process.env.VBR_API_URL
  const baseUrl = !sourceId && envUrl ? httpOrigin(envUrl) : source && httpOrigin(vbrOrigin(source))
  if (!baseUrl) return denied

  async function managedToken(refresh: boolean) {
    if (!sourceId) return null
    const matches = () => {
      const current = configStore.getById(sourceId, false)
      return current?.platform === 'vbr' && vbrOrigin(current) === baseUrl &&
        (current.authMethod === 'application') === !!application
    }
    if (!matches()) return null
    const token = refresh ? await tokenManager.refreshToken(sourceId) : await tokenManager.getToken(sourceId)
    return token && matches() ? token : null
  }

  // Header-based routes keep their existing bearer requirement for password connections.
  const useManaged = Boolean(sourceId && (application || options.useSavedToken))
  let token = useManaged ? await managedToken(false) : null
  if (!token && !application && !configStore.getVbrApplicationSelection()) {
    const marker = request.cookies.get('veeam_vbr_token_url')?.value
    if (!marker || httpOrigin(marker) === baseUrl) {
      token = request.headers.get('authorization')?.match(/^Bearer ([^\s,]+)$/i)?.[1] ?? null
    }
  }
  return { baseUrl, token, authorization: token ? 'Bearer ' + token : null,
    refresh: useManaged ? () => managedToken(true) : null }
}
