// Open Backup UI v1.4.0
import { z } from 'zod'
import type { VbrRevision } from '../vbr/revision'
import type { VbrReader } from '../server/vbr-read'
import { TopologyRequestError } from '../topology/load'
import { readOperationsCollection } from '../operations/load'
import { controlKind, type ControlKind, type ControlReview, type ControlReceipt } from './control-review'
import { loadChecks,versionOf } from './load'
import { reviewQuery } from './config-backup'

export const controlAction = reviewQuery.extend({
  targetId:z.string().uuid(),version:z.string().regex(/^[0-9a-f]{64}$/),confirmed:z.literal(true),expectedStatus:z.literal('Violation'),keyId:z.string().uuid().optional(),
}).strict()
const paths = {mfa:'/api/v1/security/settings',hostTrust:'/api/v1/generalOptions/hostAuthentication',
  proxy:'/api/v1/backupInfrastructure/proxies',ssh:'/api/v1/backupInfrastructure/managedServers'} as const
const row = z.object({id:z.string().uuid(),type:z.string(),name:z.string()}).passthrough()
const proxy = row.extend({type:z.literal('ViProxy'),server:z.object({
  hostId:z.string().uuid(),transportMode:z.string(),hostToProxyEncryption:z.boolean(),
}).passthrough()}).passthrough()
const host = row.extend({type:z.literal('LinuxHost'),credentialsStorageType:z.string(),credentialsId:z.string().uuid().nullish()}).passthrough()
const credential = z.object({id:z.string().uuid(),username:z.string(),type:z.string(),authenticationType:z.string().optional(),isDefaultAppliance:z.boolean().optional(),description:z.string().optional()})
const mfa = z.object({mfaEnabled:z.boolean()}).passthrough()
const trust = z.object({mode:z.enum(['TrustAll','TrustSpecified'])}).passthrough()
const stale = 'The VBR setting changed. Review the current settings.'
function fail(message:string,status=409):never {throw new TopologyRequestError(message,status)}
function fingerprint(id:string,kind:ControlKind,data:unknown) {return versionOf({id,kind,data})}
function isNetworkProxy(value:z.infer<typeof proxy>) {
  return value.server.transportMode === 'Network' && value.server.hostToProxyEncryption === false
}
function isPermanentHost(value:z.infer<typeof host>) {
  return value.credentialsStorageType === 'Permanent' && value.credentialsId && !value.singleUseCredentials &&
    !value.handshakeCode && value.isVBRLinuxAppliance !== true && value.isBackupServer !== true
}
async function kindFor(read:VbrReader,revision:VbrRevision,id:string) {
  const checks=await loadChecks(read,revision)
  const check=checks.data.find(check=>check.id===id)
  if(!check) return fail('This security check is unavailable.',404)
  const kind=controlKind(check.type,revision)
  if(!kind || check.status!=='Violation') return fail('The check status changed or cannot perform this action. Refresh the check.')
  return kind
}
async function credentials(read:VbrReader,revision:VbrRevision) {
  const result=await readOperationsCollection(path=>read(path,revision),'/api/v1/credentials',credential)
  if(!result.complete) return fail('VBR returned partial check results. Counts include the checks loaded.',502)
  return result.data
}
function usesPassword(record:z.infer<typeof credential>|undefined) {
  return record && (record.type==='Standard' || (record.type==='Linux' && record.authenticationType==='Password'))
}
function isKey(record:z.infer<typeof credential>) {
  return record.type==='Linux' && record.authenticationType==='SshKey' && !record.isDefaultAppliance
}
async function globalSetting(read:VbrReader,revision:VbrRevision,kind:'mfa'|'hostTrust') {
  const raw=await read(paths[kind],revision)
  if(kind==='mfa') {
    const current=mfa.parse(raw)
    return {current,needsChange:!current.mfaEnabled,body:{...current,mfaEnabled:true}}
  }
  const current=trust.parse(raw)
  // The trusted host count is a read-only aggregate, not a trust-list update.
  const body:Record<string,unknown>={...current,mode:'TrustSpecified'}
  delete body.trustedHostCount
  return {current,needsChange:current.mode==='TrustAll',body}
}
export async function reviewControl(read:VbrReader,revision:VbrRevision,id:string):Promise<ControlReview> {
  const kind=await kindFor(read,revision,id)
  const plan:ControlReview={kind,targets:[],keys:[]}
  if(kind==='mfa'||kind==='hostTrust') {
    const setting=await globalSetting(read,revision,kind)
    if(setting.needsChange) plan.targets.push({id,name:'',version:fingerprint(id,kind,setting.current)})
    return plan
  }
  const listPath=paths[kind]+'?typeFilter='+(kind==='proxy'?'ViProxy':'LinuxHost')
  const records=await readOperationsCollection(path=>read(path,revision),listPath,row)
  if(!records.complete) return fail('VBR returned partial check results. Counts include the checks loaded.',502)
  const accounts=kind==='ssh'?await credentials(read,revision):[]
  plan.keys=accounts.filter(isKey).map(key=>({id:key.id,name:[key.username,key.description].filter(Boolean).join(' · ')}))
  for(const item of records.data) {
    const p=proxy.safeParse(item),h=host.safeParse(item)
    if(kind==='proxy' ? p.success && isNetworkProxy(p.data) : h.success && isPermanentHost(h.data) && usesPassword(accounts.find(c=>c.id===h.data.credentialsId))) {
      plan.targets.push({id:item.id,name:item.name,version:fingerprint(id,kind,item)})
    }
  }
  return plan
}

type Action=z.infer<typeof controlAction>
export async function prepareControl(read:VbrReader,revision:VbrRevision,action:Action) {
  const {id,targetId,version,keyId}=action
  const kind=await kindFor(read,revision,id)
  if(kind!=='ssh' && keyId!==undefined) return fail('Invalid analyzer request.',400)
  if(kind==='mfa'||kind==='hostTrust') {
    const setting=await globalSetting(read,revision,kind)
    if(id!==targetId || !setting.needsChange || fingerprint(id,kind,setting.current)!==version) return fail(stale)
    return {kind,path:paths[kind],body:setting.body}
  }
  const path=paths[kind]+'/'+targetId
  const current=row.parse(await read(path,revision))
  if(current.id!==targetId || fingerprint(id,kind,current)!==version) return fail(stale)
  if(kind==='proxy') {
    const p=proxy.safeParse(current)
    if(!p.success || !isNetworkProxy(p.data)) return fail(stale)
    return {kind,path,body:{...p.data,server:{...p.data.server,hostToProxyEncryption:true}}}
  }
  const h=host.safeParse(current)
  if(!h.success || !isPermanentHost(h.data)) return fail(stale)
  const accounts=await credentials(read,revision)
  if(!usesPassword(accounts.find(c=>c.id===h.data.credentialsId))) return fail(stale)
  if(!accounts.some(c=>c.id===keyId && isKey(c))) return fail('Select a saved SSH key account.',400)
  return {kind,path,body:{...h.data,credentialsId:keyId}}
}
export function controlReceipt(kind:ControlKind,status:number,value:unknown):ControlReceipt|null {
  if(kind==='mfa' && status===202) {
    const approval=z.object({id:z.string().uuid(),operationId:z.number().int(),state:z.string()}).safeParse(value)
    return approval.success ? {state:'approval',id:approval.data.id} : null
  }
  if(kind==='mfa' && status===200 && mfa.safeParse(value).data?.mfaEnabled) return {state:'updated'}
  if(kind==='hostTrust' && status===200 && trust.safeParse(value).data?.mode==='TrustSpecified') return {state:'updated'}
  if((kind==='ssh'||kind==='proxy') && status===201) {
    const session=z.object({id:z.string().uuid(),sessionType:z.literal('Infrastructure')}).safeParse(value)
    if(session.success) return {state:'started',id:session.data.id}
  }
  return null
}
