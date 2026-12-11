// Open Backup UI v1.5.0
import { NextRequest,NextResponse } from 'next/server'
import { z } from 'zod'
import { withVbrRead } from '@/lib/server/vbr-read'
import { readBody } from '@/lib/server/kiosk-http'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { VbrRecoveryError } from '@/lib/recovery/error'
import { listWorkers,workerAction,workerHosts,workerId,workerTasks,workerPlacement,workerRecommendation,submitWorker,workerTestSession } from '@/lib/server/proxmox-workers'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store'}
const fail=(error:string,status:number)=>NextResponse.json({error,uncertain:false},{status,headers})
async function handle(req:NextRequest,input?:z.infer<typeof workerAction>) {
  const query=req.nextUrl.searchParams,host=query.get('hostId'),session=query.get('sessionId'),tasks=query.get('tasks')
  if ([host,session,tasks].filter(v=>v!==null).length>1 || (host!==null && !workerId.safeParse(host).success) ||
      (session!==null && !workerId.safeParse(session).success) || (tasks!==null && !workerTasks.safeParse(Number(tasks)).success))
    return fail('Invalid Proxmox worker selection.',400)
  const envelope=await withVbrRead(req,async(read,sourceName,_inventory,ctx)=>{
    try {
      const binding=input?.sourceKey??query.get('sourceKey')
      if ((input || host || session || tasks || binding!==null) && binding!==ctx.sourceKey)
        throw new VbrRecoveryError('The connected VBR source changed. Reopen this workflow.',409)
      if (!ctx.canUseExplorer) throw new VbrRecoveryError('Use a saved VBR web-console account to manage Proxmox workers.',403)
      const revision=await ctx.getRevision()
      if (revision!=='1.3-rev3') throw new VbrRecoveryError('Managing Proxmox workers requires Veeam Backup & Replication 13.2 or later.',409)
      const service=await ctx.getExplorer().getProxmoxService()
      let data
      if (input) data=await submitWorker(input,service)
      else if (host) data=await workerPlacement(service,host)
      else if (tasks) data=await workerRecommendation(service,Number(tasks))
      else if (session) data=await workerTestSession(service,session,path=>read(path,revision))
      else if (query.get('list')==='1') data={workers:await listWorkers(service)}
      else {
        const [hosts,workers]=await Promise.all([workerHosts(service),listWorkers(service)])
        data={hosts,workers}
      }
      return {status:input?.action==='create'?201:input?.action==='test'?202:200,body:{...data,sourceKey:ctx.sourceKey,sourceName}}
    } catch(error) {
      if (error instanceof VbrRecoveryError) return {status:error.status,body:{error:error.message,uncertain:error.uncertain}}
      if (error instanceof z.ZodError) return {status:502,body:{error:'VBR returned an unexpected Proxmox worker response.',uncertain:false}}
      throw error
    }
  })
  if (!envelope.ok) return envelope
  const {status,body}=await envelope.json()
  return NextResponse.json(body,{status,headers})
}
export const GET=(req:NextRequest)=>handle(req)
export async function POST(req:NextRequest) {
  if (!isSameApplicationOrigin(req)) return fail('Worker requests must come from this application.',403)
  let value:unknown
  try {value=await readBody(req,16384)} catch {return fail('Invalid Proxmox worker request.',400)}
  const parsed=workerAction.safeParse(value)
  return parsed.success?handle(req,parsed.data):fail('Check the Proxmox worker settings.',400)
}
