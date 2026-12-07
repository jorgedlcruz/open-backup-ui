// Open Backup UI v1.4.0
import { cookies } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'
import { requireConsoleApplication } from '@/lib/server/console-session'
import { requireVbrApplication } from '@/lib/server/selected-vbr-application'
import { consoleInventory,loadOperations,readConsoleDashboard } from '@/lib/vbr-console/dashboard'
import { parseHistoryQuery } from '@/lib/overview/history'
import { TopologyRequestError } from '@/lib/topology/load'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store','Vary':'Cookie'}
export async function GET(request:NextRequest){
  try {
    const params=request.nextUrl.searchParams,jar=await cookies()
    const principal=params.get('view')==='workloads'?requireVbrApplication:requireConsoleApplication
    const session=await principal(jar)
    const signal=AbortSignal.any([request.signal,AbortSignal.timeout(55_000)])
    const read=async(path:string)=>{
      const url=new URL(path,session.target)
      if(url.origin!==session.target.origin || !url.pathname.startsWith('/api/v1/'))throw new Error('Invalid resource')
      const response=await fetch(url,{headers:{Accept:'application/json',Authorization:'Bearer '+session.token,'x-api-version':'1.3-rev3'},cache:'no-store',redirect:'error',signal})
      if(!response.ok){
        await response.body?.cancel()
        throw new TopologyRequestError(response.status===403?'The assigned VBR role does not grant access to these records.':'Request failed.',response.status)
      }
      return response.json()
    }
    let result
    if(params.get('view')==='operations'){
      const range=params.get('range') || '24h'
      if(range!=='24h' && range!=='7d' && range!=='30d')return NextResponse.json({error:'Invalid time window.'},{status:400,headers})
      result=await loadOperations(read,session.identity.source,range)
    } else if(params.get('view')==='workloads'){
      const d=await consoleInventory(read)
      if(!d.available)throw new TopologyRequestError('The assigned VBR role does not grant access to these records.',403)
      result={rows:d.rows,complete:d.snapshot.objectsComplete}
    } else {
      const q=parseHistoryQuery(params)
      if(!q)return NextResponse.json({error:'Invalid time window.'},{status:400,headers})
      result=await readConsoleDashboard(read,q.days,q.mode)
    }
    if((await principal(jar)).sessionId!==session.sessionId)throw new TopologyRequestError('Reconnect the application.',401)
    return NextResponse.json(result,{headers})
  }catch(error){
    const code=Number(error && typeof error==='object' && 'status' in error ? error.status : 502)
    const status=[400,401,403,409,503].includes(code)?code:502
    return NextResponse.json({error:status===403?'The assigned VBR role does not grant access to these records.':status===401?'Connect the application to view this server.':'Request failed.'},{status,headers})
  }
}
