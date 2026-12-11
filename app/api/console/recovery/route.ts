// Open Backup UI v1.5.0
import {createHash} from 'node:crypto'
import path from 'node:path'
import {cookies} from 'next/headers'
import {NextRequest,NextResponse} from 'next/server'
import {z} from 'zod'
import {ConsoleAuthError} from '@/lib/server/console-tickets'
import {requireVbrApplication} from '@/lib/server/selected-vbr-application'
import {isSameApplicationOrigin} from '@/lib/server/request-origin'
import {boundedJson} from '@/lib/server/mcp-http'
import {RecoverySubmissions} from '@/lib/server/recovery-submissions'
import type {RecoverySend} from '@/lib/server/vbr-recovery'
import {VbrRecoveryError} from '@/lib/recovery/error'
import {guid,listVmPage,originalVmPermissions,recoverableVmKeys,scopedVmDetails,startScopedVm,startVmInput,verifyScopedStart} from '@/lib/recovery/scoped-vm'

export const dynamic='force-dynamic'
const receipts=new RecoverySubmissions(path.join(process.cwd(),'data','application-vm-recoveries'),'console-vm/final')
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers})
function fail(error:unknown) {
  if(error instanceof ConsoleAuthError||error instanceof VbrRecoveryError) {
    return json({error:error.message,...(error instanceof VbrRecoveryError&&error.uncertain?{uncertain:true}:{})},error.status)
  }
  return json({error:'VBR could not confirm recovery availability.'},502)
}
async function context(request:NextRequest) {
  const jar=await cookies(),app=await requireVbrApplication(jar)
  const sessionKey=createHash('sha256').update(JSON.stringify([app.sessionId,app.identity.sourceId,app.target.origin])).digest('hex')
  const send:RecoverySend=async(route,options)=>{
    const active=await requireVbrApplication(jar)
    if(active.sessionId!==app.sessionId||active.target.origin!==app.target.origin)throw new VbrRecoveryError('The application session changed. Reopen the recovery workflow.',409)
    const write=options?.method==='POST'
    const signal=write?AbortSignal.timeout(60000):AbortSignal.any([request.signal,AbortSignal.timeout(25000)])
    const target=new URL(route,active.target)
    if(target.origin!==active.target.origin||!target.pathname.startsWith('/api/v1/'))throw new VbrRecoveryError('Invalid recovery request.',400)
    let response:Response
    try {
      response=await fetch(target,{method:write?'POST':'GET',redirect:'error',cache:'no-store',signal,
        headers:{Accept:'application/json',Authorization:'Bearer '+active.token,'x-api-version':'1.3-rev3',...(write?{'Content-Type':'application/json'}:{})},
        ...(write?{body:JSON.stringify(options.body)}:{})})
    }catch{
      throw new VbrRecoveryError(write?'VBR did not confirm the recovery session. Check Sessions before trying again.':'The VBR server could not be reached.',502,write)
    }
    if(!response.ok) {
      await response.body?.cancel()
      if(response.status===403)throw new VbrRecoveryError('VBR denied recovery access for this application.',403)
      if(response.status===401){active.revoke();throw new VbrRecoveryError('The application token expired. Sign in again.',401)}
      if(response.status===404)throw new VbrRecoveryError('The selected VM or restore point is unavailable.',404)
      if(write&&[400,409,422].includes(response.status))throw new VbrRecoveryError('VBR rejected the original-location recovery. Check the restore point and destination.',response.status)
      throw new VbrRecoveryError(write?'VBR did not confirm the recovery session. Check Sessions before trying again.':'VBR could not confirm recovery availability.',502,write)
    }
    const body=await response.json()
    if(!write && (await requireVbrApplication(jar)).sessionId!==app.sessionId)throw new VbrRecoveryError('The application session changed. Reopen the recovery workflow.',409)
    return body
  }
  return {app,sessionKey,send,permissions:originalVmPermissions(app.token,app.identity.method==='application'?app.identity.clientId:undefined)}
}
const rows=z.array(z.tuple([guid,guid])).max(25)
export async function GET(request:NextRequest){
  try{
    const {send,sessionKey,permissions}=await context(request),query=request.nextUrl.searchParams
    if(query.has('objects')) {
      const parsed=rows.safeParse(query.get('objects')?.split(',').filter(Boolean).map(x=>x.split('|')))
      if(!parsed.success)return json({error:'Select a valid workload page.'},400)
      return json({keys:await recoverableVmKeys(send,parsed.data.map(([id,backupId])=>({id,backupId})),permissions)})
    }
    if(query.has('objectId')||query.has('backupId')) {
      const parsed=z.tuple([guid,guid]).safeParse([query.get('objectId'),query.get('backupId')])
      if(!parsed.success)return json({error:'Select a valid workload.'},400)
      return json({...await scopedVmDetails(send,parsed.data[0],parsed.data[1],permissions),sessionKey})
    }
    if(!permissions.length)return json({canRecover:false,rows:[],total:0})
    const offset=z.coerce.number().int().min(0).max(2147483600).safeParse(query.get('offset')||0)
    if(!offset.success)return json({error:'Select a valid workload page.'},400)
    const page=await listVmPage(send,offset.data)
    const keys=new Set(await recoverableVmKeys(send,page.rows,permissions))
    return json({canRecover:true,total:page.total,rows:page.rows.map(vm=>({...vm,canRecover:keys.has(vm.id+'|'+vm.backupId)}))})
  }catch(error){return fail(error)}
}
export async function POST(request:NextRequest){
  try{
    if(!request.headers.get('origin')||!isSameApplicationOrigin(request)||request.headers.get('sec-fetch-site')==='cross-site')return json({error:'Start recovery from this console.'},403)
    const {send,app,sessionKey,permissions}=await context(request)
    const input=startVmInput.safeParse(await boundedJson(request,8192).catch(()=>null))
    if(!input.success)return json({error:'Review the recovery settings.'},400)
    if(input.data.sessionKey!==sessionKey)return json({error:'The application session changed. Reopen the recovery workflow.'},409)
    await verifyScopedStart(send,input.data,permissions)
    const result=await receipts.submit({sourceKey:app.identity.sourceId,principalKey:app.identity.clientId,secret:app.sessionId},sessionKey,input.data.requestId,input.data.operation,
      input.data,()=>startScopedVm(send,input.data))
    return json(result,201)
  }catch(error){return fail(error)}
}
