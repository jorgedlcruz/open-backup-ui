// Open Backup UI v1.4.0
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { replaceFile } from './atomic-file'
import { withFileLease } from './file-lease'
import type { McpPlatform } from '../mcp/catalog'

const directory = () => path.join(process.cwd(), 'data', 'mcp')
const settingsFile = () => path.join(directory(), 'settings.json')
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export class McpError extends Error { constructor(public status: number, message: string) { super(message) } }
const equals = (a: string, b: string) => timingSafeEqual(Buffer.from(digest(a), 'hex'), Buffer.from(digest(b), 'hex'))
const sourceSchema = z.object({ id: z.string().min(1), platform: z.enum(['vbr','vbm','vro','one']), binding: z.string().regex(/^[a-f0-9]{64}$/) })
const keySchema = z.object({
  id: z.string().uuid(), name: z.string(), hash: z.string().regex(/^[a-f0-9]{64}$/),
  sources: z.array(sourceSchema), createdAt: z.string(),
  // Existing grants predate configurable lifetimes and are valid until revoked.
  expiresAt: z.iso.datetime().nullable().default(null),
})
const managementSchema = z.object({ hash:z.string().length(64), browser:z.string().length(64), expires:z.number().int() })
const stateSchema = z.object({
  version:z.literal(1), enabled:z.boolean(), keys:z.array(keySchema),
  generation:z.number().int().nonnegative().default(0), sessions:z.array(managementSchema).default([]),
})
type State = z.infer<typeof stateSchema>
export type Grant = z.infer<typeof keySchema>
export type Scope = z.infer<typeof sourceSchema>
export const commandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('enable') }).strict(), z.object({ action: z.literal('disable') }).strict(),
  z.object({
    action: z.literal('issue'), name: z.string().trim().min(1).max(80),
    sourceIds: z.array(z.string().min(1).max(150)).min(1).max(4),
    lifetimeSeconds: z.number().int().min(60).max(365 * 24 * 60 * 60).default(30 * 24 * 60 * 60),
  }).strict(),
  z.object({ action: z.literal('revoke'), id: z.string().uuid() }).strict(),
])
function isActive(key: Grant, now: number) {
  return key.expiresAt === null || Date.parse(key.expiresAt) > now
}

export async function authorizedMcpAdmin(value: string | null) {
  if (!value || value.length > 1024) return false
  const configured = process.env.OPEN_BACKUP_MCP_ADMIN_TOKEN
  if (configured && configured.length >= 32 && equals(configured, value)) return true
  try {
    const local = JSON.parse(await fs.readFile(path.join(directory(), 'admin.json'), 'utf8'))
    return typeof local.hash === 'string' && local.until > Date.now() && equals(local.hash, digest(value))
  } catch { return false }
}
export async function readMcpState(): Promise<State> {
  try { return stateSchema.parse(JSON.parse(await fs.readFile(settingsFile(), 'utf8'))) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version:1, enabled:false, keys:[], generation:0, sessions:[] }; throw error }
}
export function describeMcpState(state: State, authorized: boolean, sources: {id:string;name:string;platform:McpPlatform}[] = []) {
  return {
    enabled:state.enabled, authorized, serverTime:new Date(Date.now()).toISOString(),
    sources: authorized ? sources : [],
    keys: authorized ? state.keys.map(({ id, name, createdAt, expiresAt, sources: scoped }) =>
      ({ id, name, createdAt, expiresAt, sourceIds: scoped.map(s => s.id) })) : [],
  }
}
async function changeMcpState<T>(change:(state:State)=>T) {
  const write = () => withFileLease(settingsFile() + '.lock',15_000,async () => {
    const state = await readMcpState()
    const value = change(state)
    const temporary = settingsFile() + '.' + randomUUID() + '.tmp'
    try {
      await fs.writeFile(temporary,JSON.stringify(state),{flag:'wx',mode:0o600})
      await replaceFile(temporary,settingsFile())
    } finally { await fs.unlink(temporary).catch(() => {}) }
    return {state,value}
  })
  for (const delay of [0,25,75,150,300]) {
    if (delay) await new Promise(resolve => setTimeout(resolve,delay))
    const result = await write()
    if (result) return result
  }
  throw new McpError(409,'Settings are being updated. Retry in a moment.')
}

export const managementLifetime = 30 * 60_000
const renewalInterval = 5 * 60_000
export type Manager = { browser:string; token:string }
export const managementBinding = (origin:string,agent:string) => digest(JSON.stringify([origin,agent]))
export function managementSession(state:State,manager:Manager) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(manager.token)) return undefined
  const hash=digest(manager.token)
  return state.sessions.find(s=>s.browser===manager.browser && s.hash===hash && s.expires>Date.now())
}
function activeManager(state:State,manager:Manager) {
  const session=managementSession(state,manager)
  if (!session) throw new McpError(403,'This management session has ended.')
  return session
}
export async function createManagementSession(browser:string,expectedGeneration:number) {
  const token=randomBytes(32).toString('base64url')
  const result=await changeMcpState(state=>{
    if (state.generation!==expectedGeneration) throw new McpError(403,'The authorization request has expired. Start again.')
    state.sessions=state.sessions.filter(s=>s.expires>Date.now())
    if (state.sessions.length>=128) throw new McpError(429,'There are too many active management sessions. Try again later.')
    const expires=Date.now()+managementLifetime
    state.sessions.push({hash:digest(token),browser,expires})
    return expires
  })
  return {state:result.state,token,expires:result.value}
}
export async function getManagementSession(manager:Manager) {
  const state=await readMcpState()
  const session=managementSession(state,manager)
  if (!session || !state.enabled || session.expires>Date.now()+managementLifetime-renewalInterval)
    return {state,expires:session?.expires}
  const renewed=await changeMcpState(current=>{
    const active=activeManager(current,manager)
    if (current.enabled) active.expires=Date.now()+managementLifetime
    return active.expires
  })
  return {state:renewed.state,expires:renewed.value}
}
export async function closeManagementSession(manager:Manager) {
  return (await changeMcpState(state=>{
    const session=activeManager(state,manager)
    state.sessions=state.sessions.filter(s=>s.hash!==session.hash)
  })).state
}
export async function updateMcp(input: unknown, resolve: (ids: string[]) => Scope[], manager?:Manager) {
  const parsed = commandSchema.safeParse(input)
  if (!parsed.success) throw new McpError(400, 'Invalid MCP Settings request.')
  const command = parsed.data
  const result=await changeMcpState(state=>{
    if (manager) activeManager(state,manager)
    let token: string | undefined
    let tokenId: string | undefined
    let expiresAt: string | undefined
    if (command.action === 'enable') state.enabled = true
    if (command.action === 'disable') { state.enabled=false; state.keys=[]; state.sessions=[]; state.generation++ }
    if (command.action === 'revoke') {
      if (!state.keys.some(key => key.id === command.id)) throw new McpError(404, 'Access key was already removed.')
      state.keys = state.keys.filter(key => key.id !== command.id)
    }
    if (command.action === 'issue') {
      if (!state.enabled) throw new McpError(409, 'Enable the MCP server before creating an access key.')
      const now = Date.now()
      if (state.keys.filter(key => isActive(key, now)).length >= 64) throw new McpError(409, 'Revoke an unused access key before creating another.')
      const sources = resolve(command.sourceIds)
      if (!sources.length || sources.length !== command.sourceIds.length || new Set(sources.map(s => s.platform)).size !== sources.length)
        throw new McpError(400, 'Choose one available source per platform.')
      token = 'obui_mcp_' + randomBytes(32).toString('base64url')
      tokenId = randomUUID()
      expiresAt = new Date(now + command.lifetimeSeconds * 1000).toISOString()
      state.keys.push({id:tokenId, name:command.name, hash:digest(token), sources, createdAt:new Date(now).toISOString(), expiresAt})
    }
    return {token,tokenId,expiresAt}
  })
  return {state:result.state,...result.value}
}
export async function authorizeMcpClient(authorization: string | null) {
  const state = await readMcpState()
  if (!state.enabled) throw new McpError(404, 'MCP is disabled.')
  const token = authorization?.match(/^Bearer (obui_mcp_[a-zA-Z0-9_-]{43})$/i)?.[1]
  const hash = token && Buffer.from(digest(token),'hex')
  const key = hash && state.keys.find(k => timingSafeEqual(Buffer.from(k.hash,'hex'), hash))
  if (!key || !isActive(key, Date.now())) throw new McpError(401, 'Provide a valid MCP access key.')
  return key
}
