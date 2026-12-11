// Open Backup UI v1.5.0
import { createHash } from 'node:crypto'
import { configStore, vbrOrigin } from './config-store'
import { requireConsoleApplication } from './console-session'
import { ConsoleAuthError, revokeConsoleId } from './console-tickets'
import { readCacheScope } from './read-cache-scope'
import { tokenManager } from './token-manager'

type Jar=Parameters<typeof requireConsoleApplication>[0]

function selectedSource(jar:Jar,includePassword:boolean) {
  const id=jar.get('veeam_source_id')?.value
  const source=id ? configStore.getById(id,includePassword) : null
  return source?.platform==='vbr' && source.authMethod==='application' ? source : null
}

export function usesVbrApplication(jar:Jar) {
  return !!selectedSource(jar,false)
}

export async function requireVbrApplication(jar:Jar) {
  if (process.env.OPEN_BACKUP_UI_CONSOLE_AUTH==='true') {
    try {
      const app=await requireConsoleApplication(jar)
      return {...app,revoke:()=>revokeConsoleId(app.sessionId)}
    } catch(error) {
      // The optional console sends its password administrators to the regular
      // workspace. Only that authenticated operator may use its saved source.
      if (!(error instanceof ConsoleAuthError) || error.status!==403) throw error
    }
  }
  const source=selectedSource(jar,true)
  if (!source) throw new ConsoleAuthError('Select a VBR application data source.',403)
  if (source.protocol!=='https' || !source.username || !source.password) throw new ConsoleAuthError('Reconnect the VBR application in Data Sources.',401)
  const target=new URL(vbrOrigin(source)), binding=readCacheScope(target.origin,'',source)
  const token=await tokenManager.getToken(source.id)
  const active=selectedSource(jar,true)
  if (!active || readCacheScope(vbrOrigin(active),'',active)!==binding) throw new ConsoleAuthError('The VBR source changed. Reopen the workflow.',409)
  if (!token) throw new ConsoleAuthError('Reconnect the VBR application in Data Sources.',401)
  // A recovery review is tied to this exact grant. Renewal or switching the
  // account requires another review with the current role and object scope.
  const sessionId=createHash('sha256').update(JSON.stringify([binding,token])).digest('hex')
  const identity={method:'application' as const,clientId:source.username,sourceId:source.id,source:source.name||source.host}
  return {token,target,identity,sessionId,revoke:()=>{
    if (tokenManager.peek(source.id)?.accessToken===token) tokenManager.forget(source.id)
  }}
}
