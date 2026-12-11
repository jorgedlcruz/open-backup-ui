// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { vmwareCertificateRequest, vmwareCertificateResponse, vmwareConnectionError } from '@/lib/inventory-catalog/registration'
import { readBody } from '@/lib/server/kiosk-http'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { withVbrRead } from '@/lib/server/vbr-read'
import { selectedVbrWriteSource } from '@/lib/server/vbr-write-source'
import { TopologyRequestError } from '@/lib/topology/load'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store'}
const fail=(error:string,status:number)=>NextResponse.json({error},{headers,status})

export async function POST(request:NextRequest) {
  if(!isSameApplicationOrigin(request))return fail('Registration must originate from this application.',403)
  let body:unknown
  try {body=await readBody(request,4096)} catch {return fail('Invalid VMware connection settings.',400)}
  const parsed=vmwareCertificateRequest.safeParse(body)
  if(!parsed.success)return fail('Invalid VMware connection settings.',400)
  const {sourceKey,name,port,credentialsId}=parsed.data
  return withVbrRead(request,async(_read,_name,_browse,context)=>{
    if(context.sourceKey!==sourceKey)throw new TopologyRequestError('The selected VBR source changed. Reopen the form.',409)
    const revision=await context.getRevision()
    const connection=await selectedVbrWriteSource(request,sourceKey)
    const response=await fetch(new URL('/api/v1/connectionCertificate',connection.target),{
      method:'POST',redirect:'error',cache:'no-store',signal:context.signal,
      headers:{Accept:'application/json','Content-Type':'application/json','x-api-version':revision,Authorization:'Bearer '+connection.token},
      body:JSON.stringify({serverName:name,port,credentialsId,type:'ViHost'}),
    })
    const result:unknown=await response.json().catch(()=>null)
    if(!response.ok)throw new TopologyRequestError(vmwareConnectionError(result) ||
      'VBR could not retrieve the VMware certificate. Check the server address, port and credentials.',response.status)
    const certificate=vmwareCertificateResponse.safeParse(result)
    if(!certificate.success)throw new TopologyRequestError('VBR returned an unreadable VMware certificate.',502)
    return certificate.data
  })
}
