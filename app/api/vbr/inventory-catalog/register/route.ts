// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { withVbrRead } from '@/lib/server/vbr-read'
import { selectedVbrWriteSource } from '@/lib/server/vbr-write-source'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { readBody } from '@/lib/server/kiosk-http'
import { readOperationsCollection } from '@/lib/operations/load'
import { TopologyRequestError } from '@/lib/topology/load'
import { availableRegistrationKinds, formEnvelope, isFamily, registrationMinimum, registrationPath, registrationPayload, validateRegistration, vmwareConnectionError, vmwareCredentialLabel, type RegistrationOptions } from '@/lib/inventory-catalog/registration'
import { supportsVbrRevision, vbrRelease, type VbrRevision } from '@/lib/vbr/view-requirements'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store'}
const reply=(error:string,status:number,uncertain=false)=>NextResponse.json({error,uncertain},{status,headers})
const record=z.object({id:z.string().uuid(),name:z.string().nullish(),username:z.string().nullish(),description:z.string().nullish(),type:z.string().nullish()})
export async function GET(req:NextRequest) {
  const family=req.nextUrl.searchParams.get('family')||''
  if(!isFamily(family))return reply('Unknown inventory source type.',400)
  return withVbrRead(req,async(reader,sourceName,_browse,context)=>{
    const revision=await context.getRevision()
    const kinds=availableRegistrationKinds(family,revision)
    if(!kinds.length)throw new TopologyRequestError('This inventory source type is unavailable on the selected VBR version.',409)
    async function options(path:string) {
      try{
        const result=await readOperationsCollection(p=>reader(p,revision),path,record,5000)
        return result.data.map(r=>({id:r.id,name:family==='vmware' && path==='/api/v1/credentials' && r.username
          ? vmwareCredentialLabel(r.username,r.description) : r.name || r.username || r.description || r.id,type:r.type}))
      }catch(e){if(e instanceof TopologyRequestError && e.status===401 || e instanceof Error && ['AbortError','TimeoutError'].includes(e.name))throw e;return []}
    }
    const [credentials,cloud,repositories,hosts]=await Promise.all([
      options('/api/v1/credentials'),family==='groups'||family==='unstructured'?options('/api/v1/cloudCredentials'):[],
      family==='unstructured'?options('/api/v1/backupInfrastructure/repositories/states'):[],
      family==='unstructured'?options('/api/v1/backupInfrastructure/managedServers'):[],
    ])
    return {sourceKey:context.sourceKey,sourceName,kinds,credentials,cloud,repositories,hosts:hosts.filter(h=>h.type==='WindowsHost'||h.type==='LinuxHost')} satisfies RegistrationOptions
  })
}
export async function POST(req:NextRequest) {
  if(!isSameApplicationOrigin(req))return reply('Registration must originate from this application.',403)
  let raw:unknown
  try{ raw=await readBody(req,65536) } catch(e){const status=e && typeof e==='object' && 'status' in e ? Number(e.status) : 400;return reply('Invalid registration request.',[413,415].includes(status)?status:400)}
  const parsed=formEnvelope.safeParse(raw)
  if(!parsed.success)return reply('Invalid registration request.',400)
  const {sourceKey,family,kind,values}=parsed.data
  if(!validateRegistration(family,kind,values))return reply('Check the registration fields.',400)
  if(kind==='ViHost' && !values.certificateThumbprint?.trim())return reply('Review the VMware server certificate before registering.',400)
  const authorize=await withVbrRead(req,async(_read,_source,_browse,context)=>{
    if(context.sourceKey!==sourceKey)throw new TopologyRequestError('The selected VBR source changed. Reopen the form.',409)
    const revision=await context.getRevision()
    const minimum=registrationMinimum(family,kind)
    if(!supportsVbrRevision(revision,minimum))throw new TopologyRequestError(`This inventory source type requires VBR ${vbrRelease[minimum]} or later.`,409)
    return {revision}
  })
  if(!authorize.ok)return authorize
  const {revision}=await authorize.json() as {revision:VbrRevision}
  let connection
  try {connection=await selectedVbrWriteSource(req,sourceKey)} catch(e){return reply(e instanceof TopologyRequestError?e.message:'Could not connect to VBR.',e instanceof TopologyRequestError?e.status:502)}
  const uncertain=()=>reply('Check VBR sessions before submitting again. The registration outcome is unknown.',502,true)
  try{
    const response=await fetch(new URL(registrationPath[family],connection.target),{method:'POST',redirect:'error',cache:'no-store',
      signal:AbortSignal.any([req.signal,AbortSignal.timeout(60000)]),headers:{Accept:'application/json','Content-Type':'application/json','x-api-version':revision,Authorization:'Bearer '+connection.token},
      body:JSON.stringify(registrationPayload(family,kind,values,revision))})
    if(response.status>=400 && response.status<500){
      const reason=kind==='ViHost' ? vmwareConnectionError(await response.json().catch(()=>null)) : null
      return reply(reason || 'VBR rejected the registration (HTTP '+response.status+'). Review the source settings and account permissions.',response.status)
    }
    if(response.status!==201)return uncertain()
    const session=z.object({id:z.string().uuid()}).safeParse(await response.json())
    return session.success?NextResponse.json({sessionId:session.data.id},{status:202,headers}):uncertain()
  }catch{return uncertain()}
}
