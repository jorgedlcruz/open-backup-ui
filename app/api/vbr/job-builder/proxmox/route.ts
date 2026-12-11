// Open Backup UI v1.5.0
import { NextRequest,NextResponse } from 'next/server'
import { z } from 'zod'
import { withVbrRead } from '@/lib/server/vbr-read'
import { readBody } from '@/lib/server/kiosk-http'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { VbrRecoveryError } from '@/lib/recovery/error'
import { proxmoxJobOptions,proxmoxJobRequest,proxmoxObjects,submitProxmoxJob,type ProxmoxJobRequest } from '@/lib/job-builder/proxmox'

export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store'}
const reply=(error:string,status:number)=>NextResponse.json({error},{status,headers})
async function handle(req:NextRequest,draft?:ProxmoxJobRequest) {
  const cluster=req.nextUrl.searchParams.get('cluster')
  const binding=draft?.sourceKey??req.nextUrl.searchParams.get('sourceKey')
  if (cluster && !z.string().uuid().safeParse(cluster).success) return reply('Select a valid Proxmox host.',400)
  const envelope=await withVbrRead(req,async(read,sourceName,_browse,ctx)=>{
    try {
      if ((draft || cluster) && binding!==ctx.sourceKey) throw new VbrRecoveryError('The VBR source changed. Reopen the job wizard.',409)
      if (!ctx.canUseExplorer) throw new VbrRecoveryError('Use a saved VBR web-console account to create Proxmox jobs.',403)
      const revision=await ctx.getRevision()
      if (revision!=='1.3-rev3') throw new VbrRecoveryError('Proxmox job creation requires Veeam Backup & Replication 13.2 or later.',409)
      const web=ctx.getExplorer(),service=await web.getProxmoxService()
      const access={service,send:web.send,read:(path:string)=>read(path,revision)}
      if (draft) return {status:draft.action==='create'?201:200,body:await submitProxmoxJob(draft,access)}
      const data=cluster?{vms:(await proxmoxObjects(service,new Set([cluster]))).filter(obj=>obj.type==='VirtualMachine')}:await proxmoxJobOptions(access)
      return {status:200,body:{...data,sourceKey:ctx.sourceKey,sourceName}}
    } catch(error) {
      if (error instanceof VbrRecoveryError) return {status:error.status,body:{error:error.message,uncertain:error.uncertain}}
      if (error instanceof z.ZodError) return {status:502,body:{error:'VBR returned an unexpected Proxmox job response.'}}
      throw error
    }
  })
  if (!envelope.ok) return envelope
  const {status,body}=await envelope.json()
  return NextResponse.json(body,{status,headers})
}
export const GET=(req:NextRequest)=>handle(req)
export async function POST(req:NextRequest) {
  if (!isSameApplicationOrigin(req)) return reply('Job creation must come from this application.',403)
  let value:unknown
  try {value=await readBody(req,262144)} catch {return reply('Invalid Proxmox job request.',400)}
  const parsed=proxmoxJobRequest.safeParse(value)
  return parsed.success?handle(req,parsed.data):reply('Check the Proxmox job settings.',400)
}
