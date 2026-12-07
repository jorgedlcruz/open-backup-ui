// Open Backup UI v1.4.0
import { z } from 'zod'

const id = z.string().uuid().transform(value => value.toLowerCase())
const timestamp = z.string().datetime({offset:true})
const role = z.object({id, name:z.string().min(1), description:z.string().nullish(), isBuiltIn:z.boolean().nullish()})
export const applicationRole = role
export const secretDetails = z.object({creationTime:timestamp, expirationTime:timestamp})
export const applicationRecord = z.object({
  id, clientId:z.string().min(1), name:z.string(), description:z.string().nullish(), owner:z.string(),
  creationTime:timestamp, roles:z.array(role), secretDetails:secretDetails.nullish(),
})
export type ApplicationRole = z.infer<typeof role>
export type ApplicationRecord = z.infer<typeof applicationRecord>
export type Registration = ApplicationRecord & {revision:string}
export type RegistrationList = { sourceKey:string; sourceName:string; canManage:boolean; applications:Registration[]; roles:ApplicationRole[] }
export type RegistrationDetail = Omit<RegistrationList,'applications'> & {application:Registration}
const sourceKey = z.string().regex(/^[a-f0-9]{64}$/)
const common = {sourceKey,operationId:id}
const target = {...common,id,expectedRevision:sourceKey}
const metadata = {name:z.string().trim().min(1).max(512),description:z.string()}
const roleIds = z.array(id).min(1).refine(values=>new Set(values).size===values.length)
export const registrationAction = z.discriminatedUnion('action',[
  z.object({...common,action:z.literal('create'),...metadata,roleIds,expirationTime:timestamp}).strict(),
  z.object({...target,action:z.literal('edit'),...metadata,roleIds}).strict(),
  z.object({...target,action:z.literal('rotate'),expirationTime:timestamp}).strict(),
  z.object({...target,action:z.literal('remove')}).strict(),
])
export type RegistrationAction = z.infer<typeof registrationAction>
export type RegistrationResult = {id:string;clientId?:string;secret?:string;expirationTime?:string}

const builtIns=new Set(['backup viewer','security administrator','incident api operator'])
export function assignableApplicationRole(role:ApplicationRole) {
  return role.isBuiltIn === false || (role.isBuiltIn === true && builtIns.has(role.name.trim().toLowerCase()))
}
