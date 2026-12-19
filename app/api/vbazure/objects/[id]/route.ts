// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { azureClient, AzureSourceError } from '@/lib/server/vbazure'
import { getAzureObjectDetail } from '@/lib/vbazure/object-detail'

export const dynamic = 'force-dynamic'
const headers = {'Cache-Control':'private, no-store'}
export async function GET(request:NextRequest, {params}:{params:Promise<{id:string}>}) {
  let timer:ReturnType<typeof setTimeout> | undefined
  try {
    const client = await azureClient()
    const {id} = await params
    const detail = await Promise.race([
      getAzureObjectDetail(client,id,request.nextUrl.searchParams.get('refresh') === '1'),
      new Promise<null>(resolve=>{timer = setTimeout(()=>resolve(null),20_000)}),
    ])
    if (!detail) return NextResponse.json({pending:true},{status:202,headers})
    // Send each point once. The dedicated points array contains all generations.
    return NextResponse.json({source:{id:client.id,name:client.name},data:{...detail,object:{...detail.object,points:[]}}},{headers})
  } catch (error) {
    if (error instanceof AzureSourceError) return NextResponse.json({error:error.message},{status:error.status,headers})
    return NextResponse.json({error:'Could not read the protected object. Check the Azure appliance connection.'},{status:502,headers})
  } finally { clearTimeout(timer) }
}
