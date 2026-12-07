// Open Backup UI v1.4.0
import type { RegistrationAction } from '@/lib/identity/applications'

type OperatorLogin = {action:'authorize';sourceKey:string;username:string;password:string}
export class ApplicationError extends Error {
  constructor(message:string,readonly status:number,readonly code?:string,readonly reconcile=false,readonly id?:string) { super(message) }
}
export function needsOperator(error:unknown) {
  return error instanceof ApplicationError && !error.reconcile && (error.code==='operator_required' || error.code==='forbidden')
}
export function registrationOperationId() {
  if (typeof crypto.randomUUID==='function') return crypto.randomUUID()
  const bytes=crypto.getRandomValues(new Uint8Array(16))
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
}
export async function applicationsRequest<T>(query:string,signal:AbortSignal,body?:RegistrationAction|OperatorLogin):Promise<T> {
  const mutating=!!body && body.action!=='authorize'
  let response:Response
  try {
    response=await fetch('/api/vbr/application-registrations'+query,{signal,cache:'no-store',redirect:'error',credentials:'same-origin',
      ...(body && {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})})
  } catch {
    throw new ApplicationError(mutating ? 'Refresh the application list to check whether VBR applied the change.' : 'The VBR server could not be reached.',0,undefined,mutating)
  }
  const data=await response.json().catch(()=>null)
  if (!response.ok || !data) {
    const reconcile=mutating && (data?.partial===true || data?.uncertain===true || [404,409].includes(response.status) || !data || response.status>=500)
    throw new ApplicationError(typeof data?.error==='string' ? data.error : 'Refresh the application list to check whether VBR applied the change.',
      response.status,data?.code,reconcile,data?.id)
  }
  return data as T
}
