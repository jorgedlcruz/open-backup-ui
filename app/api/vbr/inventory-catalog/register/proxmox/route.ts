// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { proxmoxRequest, runProxmoxRegistration } from '@/lib/inventory-catalog/proxmox-registration'
import { catalogScope, inventoryCatalogCache } from '@/lib/inventory-catalog/cache'
import { vmwareCredentialLabel } from '@/lib/inventory-catalog/registration'
import { readOperationsCollection } from '@/lib/operations/load'
import { VbrRecoveryError } from '@/lib/recovery/error'
import { readBody } from '@/lib/server/kiosk-http'
import { isSameApplicationOrigin } from '@/lib/server/request-origin'
import { withVbrRead } from '@/lib/server/vbr-read'
import { supportsVbrRevision } from '@/lib/vbr/view-requirements'

export const dynamic = 'force-dynamic'
const headers = {'Cache-Control':'private, no-store'}
const credential = z.object({id:z.string().uuid(),uniqueId:z.string().uuid().nullish(),type:z.string(),
  authenticationType:z.string().nullish(),username:z.string().nullish(),description:z.string().nullish(),
  elevateToRoot:z.boolean().nullish(),useSu:z.boolean().nullish()})
const reply = (error:string,status:number) => NextResponse.json({error},{status,headers})

async function handle(req:NextRequest,input?:z.infer<typeof proxmoxRequest>) {
  const response=await withVbrRead(req,async(read,sourceName,_browse,ctx)=>{
    try {
      if (input && input.sourceKey!==ctx.sourceKey) throw new VbrRecoveryError('The VBR source changed. Reopen the registration.',409)
      const revision=await ctx.getRevision()
      if (!supportsVbrRevision(revision,'1.3-rev3'))
        throw new VbrRecoveryError('Proxmox VE cluster registration requires Veeam Backup & Replication 13.2 or later.',409)
      if (!ctx.explorerPrincipalKey) throw new VbrRecoveryError('Connect this VBR source using a saved web-console user account for Proxmox VE registration.',403)
      const service=await ctx.getExplorer().getProxmoxService()
      async function credentials() {
        const rows=await readOperationsCollection(path=>read(path,revision),'/api/v1/credentials',credential)
        return rows.data.filter(item=>item.type==='Linux' && item.authenticationType==='Password').map(item=>({
          id:item.uniqueId??item.id,name:vmwareCredentialLabel(item.username??item.id,item.description),type:'Linux',
          ...(item.username==='root' && item.elevateToRoot===true && !item.useSu ? {rootWithSudo:true} : {}),
        }))
      }
      const body=input ? await runProxmoxRegistration(input,ctx.cacheKey,service,async id=>(await credentials()).find(option=>option.id===id)) :
        {sourceKey:ctx.sourceKey,sourceName,credentials:await credentials()}
      if (input?.action==='register') inventoryCatalogCache.registrationAccepted(catalogScope(ctx.cacheKey,ctx.explorerPrincipalKey,revision))
      return {body,status:input?.action==='register'?202:200}
    } catch (error) {
      if (!(error instanceof VbrRecoveryError)) throw error
      return {body:{error:error.message,uncertain:error.uncertain},status:error.status}
    }
  })
  if (!response.ok) return response
  const {body,status}=await response.json()
  return NextResponse.json(body,{status,headers})
}

export const GET = (req:NextRequest) => handle(req)
export async function POST(req:NextRequest) {
  if (!isSameApplicationOrigin(req)) return reply('Registration must originate from this application.',403)
  let body:unknown
  try { body=await readBody(req,65536) } catch(error) {
    const status=error && typeof error==='object' && 'status' in error ? Number(error.status) : 400
    return reply('Invalid registration request.',[413,415].includes(status)?status:400)
  }
  const parsed=proxmoxRequest.safeParse(body)
  if (!parsed.success) return reply('Check the Proxmox VE registration fields.',400)
  return handle(req,parsed.data)
}
