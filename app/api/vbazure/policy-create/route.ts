// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { policyOptions, policyVms, PolicyError } from '@/lib/vbazure/policy-create-options'
import { policyRequest, vmSearch } from '@/lib/vbazure/policy-create-spec'
import { runPolicyRequest } from '@/lib/vbazure/policy-create-server'

export const dynamic = 'force-dynamic'

function json(data: unknown, status=200) {
  return NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}})
}

function failure(error: unknown) {
  if (error instanceof PolicyError) return json({error:error.message,uncertain:error.uncertain},error.status)
  if (error instanceof AzureSourceError) return json({error:error.message},error.status)
  return json({error:'Could not verify the VM policy. Check the Azure appliance connection.'},502)
}

export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams
    const client = await azureClient()
    if (params.has('source') && params.get('source') !== client.id) {
      return json({error:'The selected Azure source changed. Refresh this view.'},409)
    }
    if (!params.has('account')) return json(await policyOptions(client))
    const result = vmSearch.safeParse(Object.fromEntries(params))
    if (!result.success) return json({error:'Check the VM search options.'},400)
    const {account,q,region,offset,limit,kind,refresh} = result.data
    return json(await policyVms(client,account,q,region,offset,limit,kind,refresh === '1'))
  } catch (error) { return failure(error) }
}

export async function POST(request: NextRequest) {
  if (!request.headers.get('origin') || !isSameApplicationOrigin(request)) {
    return json({error:'Open the policy wizard in this application.'},403)
  }
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    return json({error:'Use JSON for policy requests.'},415)
  }
  try {
    const input = policyRequest.safeParse(await request.json().catch(() => null))
    if (!input.success) return json({error:'Check the VM policy settings and selected machines.'},400)
    return json(await runPolicyRequest(await azureClient(),input.data),input.data.action === 'create' ? 201 : 200)
  } catch (error) { return failure(error) }
}
