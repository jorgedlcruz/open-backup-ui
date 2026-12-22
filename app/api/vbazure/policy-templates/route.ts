// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError, submitAzureTemplate } from '@/lib/server/vbazure'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { azureRead } from '@/lib/vbazure/service'
import { isAzureId } from '@/lib/vbazure/job-session'
import { listTemplates, placementOptions, templateAssignments, templateRow } from '@/lib/vbazure/policy-templates'
import { templateBody, templateInput } from '@/lib/vbazure/policy-templates-create'

export const dynamic='force-dynamic'
const creating=new Set<string>()
const conflict='The selected Azure source changed. Refresh this page.'
const unavailable='Could not load the templates. Check the appliance connection and permissions.'
const uncertain='Creation could not be confirmed. Refresh the list before trying again.'
function json(value:unknown,status=200) {
  return NextResponse.json(value,{status,headers:{'Cache-Control':'private, no-store'}})
}
function failure(error:unknown) {
  if(error instanceof AzureSourceError)return json({error:error.message,uncertain:false},error.status)
  return json({error:unavailable,uncertain:false},502)
}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams
  const kind=params.get('kind'), id=params.get('assignments'), options=params.get('options')==='1'
  if((kind!=='storage' && kind!=='sla') || (id!==null && !isAzureId(id)) || (options && (id!==null || kind!=='storage'))) {
    return json({error:'Invalid template selection.'},400)
  }
  try {
    const client=await azureClient()
    if((id || options || params.has('source')) && params.get('source')!==client.id)return json({error:conflict},409)
    const read=azureRead(client)
    if(id)return json(await templateAssignments(read,kind,id))
    if(options)return json(await placementOptions(read))
    const data=await listTemplates(read,kind)
    if(!data.complete && !data.templates.length)return json({error:unavailable},502)
    return json({source:{id:client.id,name:client.name},asOf:new Date().toISOString(),...data})
  }catch(error){return failure(error)}
}

export async function POST(request:NextRequest) {
  if(!request.headers.get('origin') || !isSameApplicationOrigin(request))return json({error:'Open this page in the application.',uncertain:false},403)
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return json({error:'Use JSON for this request.',uncertain:false},415)
  const result=templateInput.safeParse(await request.json().catch(()=>null))
  if(!result.success)return json({error:'Check the template name and settings.',uncertain:false},400)
  const {source,draft}=result.data
  let lock:string|undefined
  try {
    const client=await azureClient()
    if(source!==client.id)return json({error:conflict,uncertain:false},409)
    const key=JSON.stringify([client.scope,draft.kind,draft.name.toLowerCase()])
    const duplicate='Choose a different name. This template already exists or is being created.'
    if(creating.has(key))return json({error:duplicate,uncertain:false},409)
    creating.add(key)
    lock=key
    const read=azureRead(client)
    const [existing,options]=await Promise.all([
      listTemplates(read,draft.kind),draft.kind==='storage'?placementOptions(read):undefined,
    ])
    if(!existing.complete)return json({error:unavailable,uncertain:false},502)
    if(existing.templates.some(t=>t.name.toLowerCase()===draft.name.toLowerCase()))return json({error:duplicate,uncertain:false},409)
    const body=templateBody(draft,options)
    if(!body)return json({error:'Select a valid repository and region for each destination.',uncertain:false},409)
    // A network failure can follow a successful native write. Never retry an ambiguous POST.
    let response:Response
    try {response=await submitAzureTemplate(client,draft.kind,body)}
    catch(error){
      if(error instanceof AzureSourceError)throw error
      return json({error:uncertain,uncertain:true},502)
    }
    if(!response.ok) {
      await response.body?.cancel().catch(()=>undefined)
      if(response.status>=500 || response.status===408)return json({error:uncertain,uncertain:true},502)
      return json({error:response.status===409?duplicate:'Veeam rejected the template. Check the settings and permissions.',uncertain:false},response.status)
    }
    const created=templateRow(await response.json().catch(()=>null),draft.kind)
    if(!created || created.name!==draft.name)return json({error:uncertain,uncertain:true},502)
    return json({created},201)
  } catch(error){return failure(error)}
  finally {if(lock)creating.delete(lock)}
}
