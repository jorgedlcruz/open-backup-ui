// Open Backup UI v1.5.0
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { applicationRecord, applicationRole, assignableApplicationRole, secretDetails, type ApplicationRecord, type Registration, type RegistrationAction, type RegistrationResult } from './applications'

export const applicationsPath='/api/v1/security/applications'
const rolesPath='/api/v1/security/roles'
export type VbrApplicationRequest=(path:string, method?:'GET'|'POST'|'PUT'|'DELETE', body?:unknown)=>Promise<unknown>
export class RegistrationError extends Error {
  constructor(message:string, readonly status:number, readonly info:{id?:string;partial?:boolean;uncertain?:boolean;code?:string}={}) {super(message)}
}
export function describeRegistration(row:ApplicationRecord):Registration {
  const revision=createHash('sha256').update(JSON.stringify([row.id,row.name,row.description??'',row.roles.map(r=>r.id).sort(),
    row.secretDetails?.creationTime??null,row.secretDetails?.expirationTime??null])).digest('hex')
  return {...row,revision}
}
const pagination=z.object({total:z.number().int().nonnegative(),skip:z.number().int().nonnegative().optional(),count:z.number().int().nonnegative()})
async function collection<T extends {id:string}>(request:VbrApplicationRequest,path:string,model:z.ZodType<T>) {
  const rows:T[]=[]
  const seen=new Set<string>()
  for(let skip=0;;) {
    const page=z.object({data:z.array(model),pagination}).parse(await request(path+'?skip='+skip+'&limit=200'))
    if((page.pagination.skip!==undefined && page.pagination.skip!==skip) || page.pagination.count!==page.data.length || page.pagination.total>50000) throw new RegistrationError('This VBR collection could not be read completely. Refresh to retry.',502)
    for(const row of page.data) {
      if(seen.has(row.id))throw new RegistrationError('The VBR collection changed while loading. Refresh to retry.',409)
      rows.push(row)
      seen.add(row.id)
    }
    skip+=page.data.length
    if(skip===page.pagination.total)return rows
    if(!page.data.length || skip>page.pagination.total)throw new RegistrationError('The VBR collection changed while loading. Refresh to retry.',409)
  }
}
export function listRegistrations(request:VbrApplicationRequest) {
  return collection(request,applicationsPath,applicationRecord).then(rows=>rows.map(describeRegistration))
}
export async function getRegistration(request:VbrApplicationRequest,id:string) {
  const app=applicationRecord.parse(await request(applicationsPath+'/'+id))
  if(app.id!==id)throw new RegistrationError('VBR returned a different application. Refresh to retry.',502)
  return describeRegistration(app)
}
export async function listApplicationRoles(request:VbrApplicationRequest) {
  return (await collection(request,rolesPath,applicationRole)).filter(assignableApplicationRole)
}
async function selectedRoles(request:VbrApplicationRequest,ids:string[]) {
  const available=new Map((await listApplicationRoles(request)).map(role=>[role.id,role]))
  const chosen=ids.map(id=>{
    const role=available.get(id)
    if(!role)throw new RegistrationError('Choose roles available for VBR applications.',400)
    return role
  })
  if(new Set(chosen.map(r=>r.isBuiltIn)).size!==1)throw new RegistrationError('Choose either built-in roles or custom roles for the application.',400)
  return chosen.map(({id,name})=>({id,name}))
}
const secretResponse=z.object({secret:z.string().min(1),details:secretDetails})
async function issueSecret(request:VbrApplicationRequest, app:ApplicationRecord, expirationTime:string):Promise<RegistrationResult> {
  const value=await request(applicationsPath+'/'+app.id+'/secrets','POST',{expirationTime})
  const result=secretResponse.safeParse(value)
  if(!result.success)throw new RegistrationError('VBR may have set a secret. Review the application before replacing it.',502,{id:app.id,uncertain:true})
  return {id:app.id,clientId:app.clientId,secret:result.data.secret,expirationTime:result.data.details.expirationTime}
}
const sameIds=(a:string[],b:string[])=>a.length===b.length&&a.every(id=>b.includes(id))
export async function applyRegistrationAction(request:VbrApplicationRequest,action:RegistrationAction):Promise<RegistrationResult> {
  if('expirationTime' in action && Date.parse(action.expirationTime)<=Date.now())throw new RegistrationError('Choose a secret expiration in the future.',400)
  if(action.action==='create') {
    const roles=await selectedRoles(request,action.roleIds)
    const value=await request(applicationsPath,'POST',{name:action.name,description:action.description,roles})
    const result=applicationRecord.safeParse(value)
    if(!result.success)throw new RegistrationError('VBR may have registered the application. Refresh the list before continuing.',502,{uncertain:true})
    const app=result.data
    if(app.name.trim().toLowerCase()!==action.name.toLowerCase() || app.secretDetails || !sameIds(app.roles.map(r=>r.id),action.roleIds)) {
      throw new RegistrationError('Review the registration returned by VBR before issuing a secret.',409,{id:app.id,partial:true})
    }
    try {return await issueSecret(request,app,action.expirationTime)}
    catch(error) {
      const uncertain=!(error instanceof RegistrationError) || !!error.info.uncertain
      throw new RegistrationError(uncertain ? 'The application was registered. Check its secret status before issuing a replacement.'
        : 'The application was registered, but VBR did not issue a secret. Open the application to set its first secret.',
        error instanceof RegistrationError ? error.status : 502,{id:app.id,partial:true,uncertain})
    }
  }
  const current=await getRegistration(request,action.id)
  if(current.revision!==action.expectedRevision)throw new RegistrationError('The application changed. Refresh and review it before continuing.',409)
  const path=applicationsPath+'/'+current.id
  if(action.action==='rotate')return issueSecret(request,current,action.expirationTime)
  if(action.action==='remove') {
    await request(path,'DELETE')
    return {id:current.id}
  }
  const updateName=current.name!==action.name || (current.description??'')!==action.description
  const updateRoles=!sameIds(current.roles.map(r=>r.id),action.roleIds)
  const roles=updateRoles ? await selectedRoles(request,action.roleIds) : null
  if(updateName)await request(path,'PUT',{name:action.name,description:action.description})
  if(roles) {
    try {await request(path+'/roles','PUT',{roles})}
    catch(error) {
      if(!updateName)throw error
      throw new RegistrationError('Application details were saved. Refresh to check which roles VBR assigned.',
        error instanceof RegistrationError ? error.status : 502,{id:current.id,partial:true,uncertain:!(error instanceof RegistrationError)||!!error.info.uncertain})
    }
  }
  return {id:current.id}
}
