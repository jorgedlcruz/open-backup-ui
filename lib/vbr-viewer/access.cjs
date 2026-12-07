// Open Backup UI v1.4.0
const viewerPath = '/vbr-viewer'
const viewerCookie = 'obui_vbr_viewer'
const localHost = 'vbr-viewer.localhost'
const loopback = ['localhost', '127.0.0.1', '[::1]', localHost]
const hostname=(url)=>url.hostname.toLowerCase().replace(/\.$/,'')

function viewerOrigin(operator, configured) {
  if (configured) {
    const url = new URL(configured)
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback.includes(hostname(url))))) {
      throw new Error('The VBR application viewer requires an HTTPS origin or loopback address.')
    }
    return url
  }
  if (!loopback.includes(hostname(operator))) return null
  const url = new URL(operator.origin)
  url.hostname = localHost
  return url
}

function viewerRoute(origin, pathname, method, configured) {
  const viewer = viewerOrigin(origin, configured)
  const belongsToViewer = pathname === viewerPath || pathname.startsWith('/api/vbr-viewer/')
  if (hostname(origin) !== localHost && (!viewer || hostname(viewer) !== hostname(origin))) {
    if (pathname === viewerPath && method === 'GET' && viewer) return {redirect: new URL(viewerPath, viewer).href}
    return belongsToViewer ? {deny:true} : null
  }
  if (viewer?.origin !== origin.origin) return {deny:true}
  if (pathname === '/' && method === 'GET') return {redirect: new URL(viewerPath, viewer).href}
  const read = method === 'GET' || method === 'HEAD'
  const asset = /^\/_next\/static\/[A-Za-z0-9_./%()\[\]-]+$/.test(pathname) && !/(?:%2e|%2f|%5c|\.\.)/i.test(pathname)
  const icon = /^\/(favicon\.ico|icon-(192|512)\.png|apple-touch-icon\.png)$/.test(pathname)
  const session = pathname === '/api/vbr-viewer/session'
  return read && (asset || icon || pathname === viewerPath || session || pathname === '/api/vbr-viewer/records')
    || session && (method === 'POST' || method === 'DELETE') ? {allow:true} : {deny:true}
}

module.exports={viewerPath,viewerCookie,viewerOrigin,viewerRoute}
