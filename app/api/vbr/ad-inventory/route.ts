// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { forestBase, forest, describeForest, jobs, credential, certificate, discovery, command, forestPayload, jobChoice, catchAllPlatform } from '@/lib/ad-inventory/model'
import { readOperationsCollection } from '@/lib/operations/load'
import { withVbrRead } from '@/lib/server/vbr-read'
import { selectedVbrWriteSource } from '@/lib/server/vbr-write-source'
import { TopologyRequestError } from '@/lib/topology/load'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { readBody } from '@/lib/server/kiosk-http'
import { searchVirtualInventory } from '@/lib/virtual-infrastructure/load'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store'}
const fail=(error:string,status:number,uncertain=false)=>NextResponse.json({error,uncertain},{status,headers})
export async function GET(request:NextRequest) {
  return withVbrRead(request,async(read,sourceName,browse,ctx)=>{
    const apiRevision=await ctx.getRevision()
    if(apiRevision!=='1.3-rev3')throw new TopologyRequestError('Active Directory forest inventory requires VBR 13.2.',409)
    const get=(path:string)=>read(path,'1.3-rev3')
    if(request.nextUrl.searchParams.get('view')==='machines'){
      const params=request.nextUrl.searchParams
      if(params.get('sourceKey')!==ctx.sourceKey)throw new TopologyRequestError('The VBR source changed. Reopen the forest wizard.',409)
      if(!['VSphere','HyperV'].includes(params.get('platform')||''))throw new TopologyRequestError('Select a virtual machine platform.',400)
      const page=await searchVirtualInventory(browse,'1.3-rev3',params)
      const machines=page.items.filter(i=>i.type==='VirtualMachine' && i.name && i.objectId && i.hostName)
        .map(({platform,type,name,objectId,hostName,urn})=>({platform,type,name,objectId,hostName,...(urn?{urn}:{})}))
      return {machines,nextSkip:page.skip+page.items.length<page.total?page.skip+page.items.length:null}
    }
    if(request.nextUrl.searchParams.get('view')==='setup'){
      const creds=await readOperationsCollection(get,'/api/v1/credentials?typeFilter=Standard',credential)
      const options=await readOperationsCollection(get,'/api/v1/jobs/states',jobChoice).catch(()=>null)
      return {sourceKey:ctx.sourceKey,sourceName,apiRevision,credentials:creds.data.filter(c=>c.type==='Standard').map(c=>({id:c.id,name:c.username})),
        jobs:(options?.data??[]).filter(j=>catchAllPlatform[j.type]).map(j=>({id:j.id,name:j.name,platform:catchAllPlatform[j.type]})),complete:creds.complete,jobsComplete:options?.complete??false}
    }
    const id=request.nextUrl.searchParams.get('id')
    if(id!==null){
      if(!z.string().uuid().safeParse(id).success)throw new TopologyRequestError('Invalid forest ID.',400)
      const record=describeForest(forest.parse(await get(forestBase+'/forests/'+id)))
      const protecting=await get(forestBase+'/forests/'+id+'/protectingJobs').then(s=>jobs.parse(s).jobs).catch(()=>null)
      return {record,protecting}
    }
    const records=await readOperationsCollection(get,forestBase+'/forests/states',forest)
    return {records:records.data.map(describeForest),complete:records.complete}
  })
}
export async function POST(request:NextRequest){
  if(!isSameApplicationOrigin(request))return fail('Open this form from the application.',403)
  let input:unknown
  try {input=await readBody(request,2*1024*1024)} catch {return fail('Invalid forest request.',400)}
  const parsed=command.safeParse(input)
  if(!parsed.success)return fail('Check the forest address, account and monitoring settings.',400)
  const f=parsed.data
  const adding=f.action==='register'
  let sent=false
  try{
    const conn=await selectedVbrWriteSource(request,f.sourceKey)
    const post=async(path:string,body:unknown)=>{
      const result=await fetch(new URL(forestBase+path,conn.target),{method:'POST',redirect:'error',cache:'no-store',
        headers:{Authorization:'Bearer '+conn.token,'Content-Type':'application/json',Accept:'application/json','x-api-version':'1.3-rev3'},
        signal:AbortSignal.any([request.signal,AbortSignal.timeout(90000)]),body:JSON.stringify(body)})
      if(!result.ok)throw new TopologyRequestError('VBR could not complete the forest request (HTTP '+result.status+'). Check the account, certificate and configuration.',result.status)
      return result.json()
    }
    if(f.action==='certificate'){
      const reply=certificate.parse(await post('/forestCertificate',{serverName:f.serverName,credentialsId:f.credentialsId}))
      return NextResponse.json(reply.certificate,{headers})
    }
    if(f.action==='discover'){
      const found=discovery.parse(await post('/discoverForest',{serverName:f.serverName,credentialsId:f.credentialsId,certificateThumbprint:f.thumbprint}))
      return NextResponse.json({found},{headers})
    }
    if(f.action==='jobs'){
      const protecting=await post('/discoverProtectingJobs',{domainControllers:f.domainControllers}).then(v=>jobs.parse(v).jobs)
      return NextResponse.json({protecting},{headers})
    }
    sent=true
    const reply=await post('/forests?performRescan='+f.settings.rescan,forestPayload(f.credentialsId,f.discovery,f.settings))
    const session=z.object({id:z.string().uuid()}).parse(reply)
    return NextResponse.json({sessionId:session.id},{status:202,headers})
  }catch(e){
    if(e instanceof TopologyRequestError && e.status<500)return fail(e.message,e.status)
    return sent&&adding ? fail('VBR may have accepted registration. Check the forest list and Sessions before submitting again.',502,true)
      :fail('VBR could not verify the forest. Check the connection and retry.',502)
  }
}
