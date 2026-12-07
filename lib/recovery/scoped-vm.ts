// Open Backup UI v1.4.0
import {z} from 'zod'
import {VbrRecoveryError} from './error'
import type {RecoverySend} from '../server/vbr-recovery'

export const vmOperations=['StartViVMInstantRecovery','StartEntireVmRestore'] as const
export type VmOperation=typeof vmOperations[number]
export const operationLabels:Record<VmOperation,string>={StartViVMInstantRecovery:'VMware Instant Recovery',StartEntireVmRestore:'Entire VM restore'}
export type ScopedVm={id:string;backupId:string;name:string}
export type ScopedPoint={id:string;creationTime:string;type:string;operations:VmOperation[]}
export const guid=z.string().uuid().transform(id=>id.toLowerCase())
const objectModel=z.object({id:guid,backupId:guid,name:z.string(),platformName:z.string(),type:z.string()})
const pointModel=z.object({id:guid,backupId:guid,platformName:z.string(),creationTime:z.string(),type:z.string(),
  allowedOperations:z.array(z.string()).nullish(),malwareStatus:z.string().nullish(),isIncomplete:z.boolean().optional(),isCorrupted:z.boolean().optional()})
const pagination=z.object({total:z.number().int().nonnegative(),skip:z.number().int().nonnegative()})
const vmPage=z.object({data:z.array(objectModel),pagination})
const pointPage=z.object({data:z.array(pointModel),pagination})
const pageSize=50
const unavailable=()=>new VbrRecoveryError('The selected VM is unavailable for this application.',404)
const denied=()=>new VbrRecoveryError('This application cannot recover the selected VM to its original location.',403)
const isVm=(row:z.infer<typeof objectModel>)=>row.type==='VM'&&row.platformName==='VMware'

// These are VBR 13.2 AccessModel.Permissions values in JWTs returned by the server's
// client_credentials grant. Only call this with the server-held grant, never a request header.
export function originalVmPermissions(token:string,clientId?:string):VmOperation[] {
  const parts=token.split('.')
  if(parts.length!==3 || !parts.every(Boolean))return []
  try {
    const claims=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'))
    if((clientId!==undefined && claims.client_id!==clientId)||!Number.isFinite(claims.exp)||claims.exp*1000<=Date.now()||!Array.isArray(claims.permissions))return []
    const permissions=new Set(claims.permissions)
    if(!permissions.has('20805'))return [] // PerformRestoreToOriginal
    return vmOperations.filter(op=>permissions.has(op==='StartViVMInstantRecovery'?'101':'100'))
  }catch{return []}
}

export async function listVmPage(send:RecoverySend,offset:number) {
  const page=vmPage.parse(await send('/api/v1/backupObjects?typeFilter=VM&platformNameFilter=VMware&limit=25&skip='+offset))
  if(page.pagination.skip!==offset || page.data.length>25 || page.data.some(row=>!isVm(row)))throw new VbrRecoveryError('VBR returned an unexpected workload page.',502)
  return {rows:page.data.map(({id,backupId,name})=>({id,backupId,name})),total:page.pagination.total}
}
function operations(point:z.infer<typeof pointModel>,backupId:string,permissions:VmOperation[]) {
  if(point.backupId!==backupId || point.platformName!=='VMware'||point.isIncomplete||point.isCorrupted||['Suspicious','Infected'].includes(point.malwareStatus||''))return []
  return permissions.filter(op=>point.allowedOperations?.includes(op))
}
async function vmObject(send:RecoverySend,objectId:string,backupId:string):Promise<ScopedVm> {
  const row=objectModel.parse(await send('/api/v1/backupObjects/'+guid.parse(objectId)))
  if(!isVm(row)||row.id!==objectId||row.backupId!==backupId)throw unavailable()
  return {id:row.id,backupId:row.backupId,name:row.name}
}

export async function scopedVmDetails(send:RecoverySend,objectId:string,backupId:string,permissions:VmOperation[],firstOnly=false) {
  if(!permissions.length)throw denied()
  const vm=await vmObject(send,objectId,backupId)
  const points:ScopedPoint[]=[]
  let skip=0
  for(let n=0;n<200;n++) {
    const page=pointPage.parse(await send('/api/v1/backupObjects/'+vm.id+'/restorePoints?orderColumn=CreationTime&orderAsc=false&limit='+pageSize+'&skip='+skip))
    if(page.pagination.skip!==skip||page.data.length>pageSize)break
    for(const row of page.data) {
      const allowed=operations(row,vm.backupId,permissions)
      if(!allowed.length)continue
      points.push({id:row.id,creationTime:row.creationTime,type:row.type,operations:allowed})
      if(firstOnly)return {vm,points}
    }
    skip+=page.data.length
    if(skip>=page.pagination.total)return {vm,points}
    if(!page.data.length)break
  }
  throw new VbrRecoveryError('VBR returned an incomplete restore point list.',502)
}

export async function recoverableVmKeys(send:RecoverySend,rows:Pick<ScopedVm,'id'|'backupId'>[],permissions:VmOperation[]) {
  const keys:string[]=[]
  if(!permissions.length)return keys
  // Bound the number of concurrent native workload and restore point reads per grid page.
  for(let i=0;i<rows.length;i+=4) {
    const chunk=rows.slice(i,i+4)
    const results=await Promise.all(chunk.map(async row=>{
      try{return (await scopedVmDetails(send,row.id,row.backupId,permissions,true)).points.length>0}
      catch(error){if(error instanceof VbrRecoveryError&&[403,404].includes(error.status))return false;throw error}
    }))
    chunk.forEach((row,i)=>{if(results[i])keys.push(row.id+'|'+row.backupId)})
  }
  return keys
}

export const startVmInput=z.object({objectId:guid,backupId:guid,pointId:guid,operation:z.enum(vmOperations),
  reason:z.string().trim().max(2048),requestId:guid,sessionKey:z.string().regex(/^[a-f0-9]{64}$/)}).strict()

export async function verifyScopedStart(send:RecoverySend,input:z.infer<typeof startVmInput>,permissions:VmOperation[]) {
  if(!permissions.includes(input.operation))throw denied()
  const {points}=await scopedVmDetails(send,input.objectId,input.backupId,permissions)
  if(!points.some(p=>p.id===input.pointId&&p.operations.includes(input.operation)))throw denied()
  // Require VBR to confirm both the VM's point membership and the point's current capabilities.
  const exact=pointModel.parse(await send('/api/v1/restorePoints/'+input.pointId))
  if(exact.id!==input.pointId||!operations(exact,input.backupId,permissions).includes(input.operation))throw denied()
}

export async function startScopedVm(send:RecoverySend,input:z.infer<typeof startVmInput>) {
  const instant=input.operation==='StartViVMInstantRecovery'
  const body={type:'OriginalLocation',restorePointId:input.pointId,reason:input.reason,powerUp:false,overwrite:false,
    ...(instant?{nicsEnabled:false,vmTagsRestoreEnabled:true}:{quickRollback:false,restoreProxies:{autoSelectEnabled:true}})}
  const result=await send(instant?'/api/v1/restore/instantRecovery/vSphere/vm':'/api/v1/restore/vmRestore/vSphere',{method:'POST',body,mutation:true})
  const confirm=z.object({id:guid,state:z.string().optional()}).safeParse(result)
  if(!confirm.success)throw new VbrRecoveryError('VBR did not confirm the recovery session. Check Sessions before trying again.',502,true)
  return {sessionId:confirm.data.id,status:confirm.data.state}
}
