// Open Backup UI v1.5.0
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { readOperationsCollection } from '../operations/load'
import { TopologyRequestError } from '../topology/load'
import type { VbrReader } from '../server/vbr-read'
import type { VbrRevision } from '../vbr/revision'
import { loadChecks, versionOf } from './load'
import { isPasswordFinding, type PasswordChoice, type PasswordKind, type PasswordReview } from './passwords-review'

export const passwordQuery = z.object({id:z.string().uuid(),sourceKey:z.string().regex(/^[a-f0-9]{64}$/)}).strict()
export const passwordAction = passwordQuery.extend({
  ticket:z.string().uuid(),recordId:z.string().uuid(),kind:z.enum(['encryption','credential']),
  password:z.string().min(1).max(4096),confirmed:z.literal(true),
}).strict()
type PasswordAction = z.infer<typeof passwordAction>
const recordsPath = {credential:'/api/v1/credentials',encryption:'/api/v1/encryptionPasswords'}
const recordSchema = z.object({
  id:z.string().uuid(),type:z.string().nullish(),username:z.string().nullish(),hint:z.string().nullish(),
  authenticationType:z.string().nullish(),isDefaultAppliance:z.boolean().nullish(),isImported:z.boolean().nullish(),
  creationTime:z.string().nullish(),modificationTime:z.string().nullish(),
})
type PasswordRecord = z.infer<typeof recordSchema>
const stale = () => new TopologyRequestError('Review the current password records before applying a change.',409)
const reviewTickets = new Map<string,{scope:string;finding:string;expires:number;records:Map<string,string>}>()
const changing = new Set<string>()
function eligible(row:PasswordRecord,kind:PasswordKind) {
  if (kind === 'encryption') return row.isImported === false && typeof row.hint === 'string'
  return !!row.username && row.isDefaultAppliance !== true &&
    (row.type === 'Standard' || (row.type === 'Linux' && row.authenticationType === 'Password'))
}
function allowed(type:string|undefined|null,kind:PasswordKind) {
  return type === 'PasswordsRotation' || type === (kind === 'encryption' ? 'EncryptionPasswordsComplexityRules' : 'CredentialsPasswordsComplexityRules')
}
async function finding(read:VbrReader,revision:VbrRevision,id:string) {
  const checks = await loadChecks(read,revision)
  const row = checks.data.find(item=>item.id.toLowerCase() === id.toLowerCase())
  if (!row) throw new TopologyRequestError('This security check is unavailable.',404)
  if (row.status !== 'Violation' || !isPasswordFinding(row.type)) throw stale()
  return row.type
}
export async function reviewPasswords(read:VbrReader,revision:VbrRevision,id:string,scope:string):Promise<PasswordReview> {
  const type = await finding(read,revision,id)
  const records = new Map<string,string>()
  const groups = await Promise.all((['encryption','credential'] as const).map(async kind=>{
    if (!allowed(type,kind)) return []
    const page = await readOperationsCollection(path=>read(path,revision),recordsPath[kind],recordSchema)
    if (!page.complete) throw new TopologyRequestError('VBR returned an incomplete password inventory.',502)
    return page.data.filter(row=>eligible(row,kind)).map((row):PasswordChoice=>{
      records.set(kind+'/'+row.id,versionOf(row))
      return {kind,id:row.id,name:(kind === 'encryption' ? row.hint : row.username) || row.id,
        modified:kind === 'encryption' ? row.modificationTime ?? null : null}
    })
  }))
  const now = Date.now()
  for (const [key,value] of reviewTickets) if (value.expires <= now) reviewTickets.delete(key)
  if (reviewTickets.size >= 200) reviewTickets.delete(reviewTickets.keys().next().value!)
  const ticket = randomUUID()
  reviewTickets.set(ticket,{scope,finding:id,expires:now+600000,records})
  return {ticket,choices:groups.flat().sort((a,b)=>a.name.localeCompare(b.name))}
}
export async function applyPassword(read:VbrReader,revision:VbrRevision,action:PasswordAction,scope:string,
  send:(path:string,body:{password:string;hint?:string})=>Promise<void>) {
  const review = reviewTickets.get(action.ticket)
  const recordKey = action.kind+'/'+action.recordId
  const target = action.sourceKey+'/'+recordKey
  if (!review || review.scope !== scope || review.finding !== action.id || review.expires <= Date.now() ||
    !review.records.has(recordKey) || changing.has(target)) throw stale()
  changing.add(target)
  try {
    const type = await finding(read,revision,action.id)
    if (!allowed(type,action.kind)) throw stale()
    const path = recordsPath[action.kind]+'/'+action.recordId
    const row = recordSchema.parse(await read(path,revision))
    if (row.id !== action.recordId || !eligible(row,action.kind) || review.records.get(recordKey) !== versionOf(row)) throw stale()
    // The saved-account API has no password-change timestamp. Invalidate pending
    // reviews before sending, including when VBR's acknowledgement is lost.
    for (const other of reviewTickets.values()) if (other.scope.startsWith(action.sourceKey+'/')) other.records.delete(recordKey)
    reviewTickets.delete(action.ticket)
    await send(path+'/changepassword',action.kind === 'encryption' ? {password:action.password,hint:row.hint!} : {password:action.password})
  } finally { changing.delete(target) }
}
