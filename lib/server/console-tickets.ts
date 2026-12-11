// Open Backup UI v1.5.0
import { createHash, randomBytes } from 'node:crypto'
import runtime from 'node:process'

export type ConsoleIdentity = {
  kind: 'application' | 'restricted' | 'operator'
  method: 'application' | 'password'
  clientId?: string
  username?: string
  source: string
  sourceId: string
  expiresAt: number
}
export type ConsoleTicket = { identity: ConsoleIdentity; origin: string; sourceUrl: string; token: string }
type Jar = { get(name: string): {value:string} | undefined }
export function consoleSignInEnabled() {
  const mode = process.env.OPEN_BACKUP_UI_CONSOLE_AUTH
  if (mode !== 'lan') return mode === 'true'
  // A preview launcher may attest a direct loopback socket at HTTP ingress.
  // Without that request-local proof, every request requires sign-in.
  const local = (runtime as typeof runtime & { obuiLocalPreviewRequest?: { getStore(): unknown } }).obuiLocalPreviewRequest
  return local?.getStore() !== true
}
export class ConsoleAuthError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}
// The Node middleware, RSC and route handlers have distinct module graphs. Keep their
// opaque tickets on the native process. A process restart requires fresh credentials.
const owner=runtime as typeof runtime & { obuiConsoleSessions?: Map<string,ConsoleTicket> }
const sessions=owner.obuiConsoleSessions??=new Map<string,ConsoleTicket>()
const digest=(key:string)=>createHash('sha256').update(key).digest('hex')
export function consoleCookie(origin:URL) {
  return 'obui_console_'+(origin.port || (origin.protocol==='https:'?'443':'80'))
}
export function consoleTicket(jar:Jar,origin:URL) {
  const key=jar.get(consoleCookie(origin))?.value
  if(!key || !/^[A-Za-z0-9_-]{43}$/.test(key))return null
  const id=digest(key), state=sessions.get(id)
  if(!state || state.origin!==origin.origin)return null
  if(state.identity.expiresAt<=Date.now()){sessions.delete(id);return null}
  return {id,state}
}
export function releaseConsoleTicket(jar:Jar,origin:URL) {
  const current=consoleTicket(jar,origin)
  if(current)sessions.delete(current.id)
}
export function revokeConsoleId(id:string) { sessions.delete(id) }
export function issueConsoleTicket(state:ConsoleTicket, prior:Jar) {
  for(const [id,s] of sessions)if(s.identity.expiresAt<=Date.now())sessions.delete(id)
  if(sessions.size>=1000)throw new ConsoleAuthError('Sign-in capacity reached. Try again later.',503)
  const key=randomBytes(32).toString('base64url')
  releaseConsoleTicket(prior,new URL(state.origin))
  sessions.set(digest(key),state)
  return key
}
