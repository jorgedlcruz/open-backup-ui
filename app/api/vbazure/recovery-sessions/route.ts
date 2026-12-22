// Open Backup UI v1.6.0
import { NextRequest, NextResponse } from 'next/server'
import { AzureSourceError, azureClient } from '@/lib/server/vbazure'
import { azureRead, cached, type Pending } from '@/lib/vbazure/service'
import { collectRecoverySessions, type RecoveryHistory } from '@/lib/vbazure/recovery-sessions'
import { mergeRecoveryHistory } from '@/lib/server/azure-recovery-history'

export const dynamic = 'force-dynamic'
const histories = new Map<string,Pending<RecoveryHistory>>()
const headers = {'Cache-Control':'private, no-store'}

export async function GET(request:NextRequest) {
  const params=request.nextUrl.searchParams
  const period=params.get('days') ?? 'all'
  if (!['7','30','all'].includes(period)) return NextResponse.json({error:'Choose 7 days, 30 days or all history.'},{status:400,headers})
  const days=period==='7' ? 7 : period==='30' ? 30 : 'all'
  try {
    const client=await azureClient()
    const now=new Date()
    const key=[client.scope,days,now.toISOString().slice(0,10)].join('/')
    const native=await cached(histories,key,()=>collectRecoverySessions(azureRead(client),days,now),
      params.get('refresh')==='1',15_000)
    const data=await mergeRecoveryHistory(client,native,days)
    return NextResponse.json({source:{id:client.id,name:client.name},data},{headers})
  } catch (error) {
    if (error instanceof AzureSourceError) return NextResponse.json({error:error.message},{status:error.status,headers})
    return NextResponse.json({error:'Recovery history is unavailable. Check the Azure appliance connection.'},{status:502,headers})
  }
}
