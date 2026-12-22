// Open Backup UI v1.6.0
import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError, submitAzureVnetPolicy, type AzureClient } from '@/lib/server/vbazure'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { azureRead, invalidateAzurePolicies } from '@/lib/vbazure/service'
import { currentPolicy, networkOptions, networkUpdate, NetworkPolicyError, updateBody, type NetworkPolicyData } from '@/lib/vbazure/network-policy'

export const dynamic='force-dynamic'
const saving=new Set<string>()
const changed='The network policy changed. Refresh before saving.'
const uncertain='The update could not be confirmed. Refresh to check the network policy.'
function json(data:unknown,status=200) {
  return NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}})
}

async function load(client:AzureClient) {
  const read=azureRead(client)
  const [raw,options]=await Promise.all([read('/api/v10/policy/vnet'),networkOptions(read)])
  const current=currentPolicy(raw)
  const revision=createHash('sha256').update(JSON.stringify([client.scope,current])).digest('hex')
  return {current,options,revision}
}

function failure(error:unknown) {
  if(error instanceof AzureSourceError)return json({error:error.message},error.status)
  if(error instanceof NetworkPolicyError)return json({error:error.message},400)
  return json({error:'Could not load the network policy.'},502)
}

export async function GET(){
  try {
    const client=await azureClient()
    const {current:{draft,assigned,discovered},options,revision}=await load(client)
    return json({source:client.id,sourceName:client.name,asOf:new Date().toISOString(),
      revision,draft,assigned,discovered,...options} satisfies NetworkPolicyData)
  } catch(error){return failure(error)}
}

export async function PUT(request:NextRequest){
  if(!request.headers.get('origin') || !isSameApplicationOrigin(request))return json({error:'Forbidden'},403)
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return json({error:'Invalid request'},415)
  try {
    const parsed=networkUpdate.safeParse(await request.json().catch(()=>null))
    if(!parsed.success)return json({error:'Network configuration is incomplete.'},400)
    const client=await azureClient()
    if(client.id!==parsed.data.source || saving.has(client.scope))return json({error:changed},409)
    saving.add(client.scope)
    try {
      const {current,options,revision}=await load(client)
      if(revision!==parsed.data.revision)return json({error:changed},409)
      const body=updateBody(current,options,parsed.data.draft)
      let result:Response
      try {
        result=await submitAzureVnetPolicy(client,body)
      } catch(error) {
        if(error instanceof AzureSourceError)throw error
        return json({error:uncertain,uncertain:true},502)
      }
      await result.body?.cancel().catch(()=>{})
      if(result.status!==204){
        if(result.status>=400 && result.status<500)return json({error:'Veeam rejected the network policy update.'},result.status)
        return json({error:uncertain,uncertain:true},502)
      }
      invalidateAzurePolicies(client.scope)
      return json({saved:true})
    } finally {saving.delete(client.scope)}
  } catch(error){return failure(error)}
}
