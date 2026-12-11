// Open Backup UI v1.5.0
import { managedServerTypes } from './platforms'

// Preserve an explicitly pasted :443. URL.port erases the HTTPS default.
export function normalizeProxmoxAddress(value: string): { host: string; port?: number } | null {
  const raw = value.trim().replace(/^https:\/\//i, '').replace(/\/$/, '')
  if (!raw || /[\s/@\\?#%]/.test(raw)) return null
  const match = /^([a-z0-9.-]+)(?::(\d{1,5}))?$/i.exec(raw)
  if (!match) return null
  const host = match[1]
  const port = match[2] ? Number(match[2]) : undefined
  if (port !== undefined && (port < 1 || port > 65535)) return null
  try {
    const parsed = new URL('https://' + host)
    if (host.toLowerCase() !== parsed.hostname || host.length > 253 ||
      !host.replace(/\.$/, '').split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))) return null
    return { host: parsed.hostname, port }
  } catch { return null }
}

type Enrollment = { host: string; aliases: string[]; source: string; submitted: number }
type NodeAddress = { host: string; name: string }
const managedServers = '/vbr/infrastructure/managed-servers'
export const enrollmentWindow = 120_000
export const enrollmentDelays = [3000, 6000, 12000, 18000, 25000] as const

function hostname(value: string) {
  return normalizeProxmoxAddress(value)?.host.replace(/\.$/, '') ?? ''
}

function sameHost(a: string, b: string) {
  if (!a || !b) return false
  if (a === b) return true
  // VBR can report the entry node by short DNS name. Two different FQDNs
  // sharing a first label are still different hosts.
  return !a.includes('.') ? b.startsWith(a + '.') : !b.includes('.') && a.startsWith(b + '.')
}

export function proxmoxInventoryHref(entry: string, nodes: NodeAddress[], source: string, submitted: number) {
  const host = hostname(entry)
  const params = new URLSearchParams({ platform: 'proxmox' })
  if (host && source) {
    params.set('expectedHost', host)
    params.set('source', source)
    params.set('submitted', String(submitted))
    const candidates = nodes.filter(node => [node.host, node.name].some(value => sameHost(host, hostname(value))))
    const node = candidates.length === 1 ? candidates[0] : nodes.length === 1 ? nodes[0] : undefined
    if (node) for (const value of new Set([hostname(node.host), hostname(node.name)])) {
      if (value && value !== host) params.append('alias', value)
    }
  }
  return managedServers + '?' + params.toString()
}

export function readProxmoxEnrollment(params: Pick<URLSearchParams, 'get' | 'getAll'>, now: number): Enrollment | null {
  if (params.get('platform') !== 'proxmox') return null
  const host = hostname(params.get('expectedHost') ?? '')
  const source = params.get('source')
  const submitted = Number(params.get('submitted'))
  if (!host || !source || source.length > 256 || !Number.isSafeInteger(submitted) ||
      submitted <= 0 || submitted > now || now - submitted >= enrollmentWindow) return null
  return { host, source, submitted, aliases: params.getAll('alias').slice(0, 2).map(hostname).filter(Boolean) }
}

export function waitingForProxmoxEnrollment(expected: Enrollment | null, inventory: {
  sourceKey?: string; servers: { available: boolean; data: { name?: string | null; type?: string | null }[] }
}) {
  if (!expected || inventory.sourceKey !== expected.source || !inventory.servers.available) return false
  const names = [expected.host, ...expected.aliases]
  const returned = new Set(inventory.servers.data.filter(server => managedServerTypes.proxmox.includes(server.type ?? ''))
    .map(server => hostname(server.name ?? '')).filter(Boolean))
  if (names.some(name => returned.has(name))) return false
  const possible = [...returned].filter(value => names.some(name => {
    // A discovered short alias must not override an explicitly known DNS domain.
    if (!name.includes('.') && names.some(known => known.startsWith(name + '.'))) return false
    return sameHost(name, value)
  }))
  return possible.length !== 1
}
