// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { azureRead, getAzureInventory, cached, type Pending } from '@/lib/vbazure/service'
import { collectJobDetail, type AzureJobDetail } from '@/lib/vbazure/job'
import { collectJobRun, isAzureId, type JobRun } from '@/lib/vbazure/job-session'

export const dynamic = 'force-dynamic'
const jobs = new Map<string,Pending<AzureJobDetail|null>>()
const runs = new Map<string,Pending<JobRun|null>>()

function json(data:unknown,status=200) {
  return NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}})
}

export async function GET(request:NextRequest) {
  const params = request.nextUrl.searchParams
  const id = (params.get('id')??'').toLowerCase()
  const session = params.get('session')?.toLowerCase()
  const refresh = params.get('refresh')==='1'
  if (!isAzureId(id) || (session!==undefined && !isAzureId(session))) return json({error:'Invalid policy or session ID.'},400)
  let timer:ReturnType<typeof setTimeout>|undefined
  try {
    const client = await azureClient()
    const source = {id:client.id,name:client.name}
    if (session && params.get('source')!==client.id) return json({error:'The selected Azure source changed. Refresh this page.'},409)
    const read = azureRead(client)
    const key = client.scope+'/'+id
    const promise = session ? cached(runs,key+'/'+session,()=>collectJobRun(read,id,session),refresh)
      : getAzureInventory(client,{refresh,days:30}).then(inventory=>
        cached(jobs,key+'/'+inventory.asOf,()=>collectJobDetail(read,inventory,id),refresh))
    const value = await Promise.race([promise,new Promise<undefined>(resolve=>{timer=setTimeout(()=>resolve(undefined),20000)})])
    if (value===undefined) return json({pending:true},202)
    if (!value) return json({error:session?'This session could not be matched to this policy.':'Policy not found on the selected Azure appliance.'},404)
    return json({data:value,source})
  } catch (error) {
    if (error instanceof AzureSourceError) return json({error:error.message},error.status)
    return json({error:'Could not load this Azure policy. Check the appliance connection and try again.'},502)
  } finally { clearTimeout(timer) }
}
