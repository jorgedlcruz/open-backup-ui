// Open Backup UI v1.4.0
import type { Board, Widget } from './model'
import type { Presentation } from './presentation'
import type { ThemeType } from '../themes'

export type PublicKiosk = {
  name: string; updatedAt: string; refresh: Board['refresh']; gap: number; theme: ThemeType; mode: 'light' | 'dark'
  widgets: { widget: Widget; presentation?: Presentation; error?: string }[]
}
export type SharedLink = { id: string; name: string; url: string; protected: boolean; updatedAt: string }

export { publicPathAllowed } from './public-paths.cjs'
export function configuredPublicOrigin(value?: string) {
  if (!value) return null
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('KIOSK_PUBLIC_ORIGIN must be an HTTP(S) origin without a path.')
  return url.origin
}

const localViewer = 'kiosk.localhost'
const loopbackNames = new Set(['localhost', '127.0.0.1', '[::1]'])
const hostName = (url: URL) => url.hostname.toLowerCase().replace(/\.$/, '')

/** LAN and internet viewers need an explicitly configured, reachable guest name. */
export function kioskOriginForEditor(editorOrigin: string, configured: string | null) {
  if (configured) return configured
  const editor = new URL(editorOrigin)
  if (!loopbackNames.has(hostName(editor))) return null
  editor.hostname = localViewer
  return editor.origin
}

export function kioskHostRole(requestOrigin: string, configured: string | null, legacyAppOrigin?: string): 'guest' | 'private' | 'disabled' {
  const incoming = new URL(requestOrigin)
  if (configured) {
    const viewer = new URL(configured)
    if (hostName(incoming) === hostName(viewer)) {
      if (incoming.port === viewer.port) return incoming.protocol === viewer.protocol ? 'guest' : 'disabled'
      // An older two-listener deployment can use the same host on its private port.
      const legacyEditor = configuredPublicOrigin(legacyAppOrigin ?? 'http://127.0.0.1:3101')
      if (hostName(incoming) !== localViewer && incoming.origin === legacyEditor) return 'private'
      return 'disabled'
    }
  }
  if (hostName(incoming) === localViewer) return configured ? 'disabled' : 'guest'
  return 'private'
}
