// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { AzureSourceError, azureClient } from '@/lib/server/vbazure'
import { azureRead, cached, type Pending } from '@/lib/vbazure/service'
import { collectRecoverySessions, type RecoveryHistory } from '@/lib/vbazure/recovery-sessions'

export const dynamic = 'force-dynamic'
const histories = new Map<string,Pending<RecoveryHistory>>()
const headers = {'Cache-Control':'private, no-store'}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams
  const days=params.get('days') ?? '30'
  if (days!=='7' && days!=='30') return NextResponse.json({error:'Choose 7 or 30 days.'},{status:400,headers})
  try {
    const client=await azureClient()
    const now=new Date()
    const key=[client.scope,days,now.toISOString().slice(0,10)].join('/')
    const data=await cached(histories,key,()=>collectRecoverySessions(azureRead(client),days==='7' ? 7 : 30,now),
      params.get('refresh')==='1',15_000)
    return NextResponse.json({source:{id:client.id,name:client.name},data},{headers})
  } catch (error) {
    if (error instanceof AzureSourceError) return NextResponse.json({error:error.message},{status:error.status,headers})
    return NextResponse.json({error:'Recovery history is unavailable. Check the Azure appliance connection.'},{status:502,headers})
  }
}
