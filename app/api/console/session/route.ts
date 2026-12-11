// Open Backup UI v1.5.0
import { NextRequest, NextResponse } from 'next/server'
import { applicationOrigin } from '@/lib/server/request-origin'
import { authenticateConsole, consoleLogin, consoleSource } from '@/lib/server/console-session'
import { ConsoleAuthError, consoleCookie, consoleTicket, issueConsoleTicket, releaseConsoleTicket } from '@/lib/server/console-tickets'
import { boundedJson } from '@/lib/server/mcp-http'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}
const json=(value:unknown,status=200)=>NextResponse.json(value,{status,headers})
function originForWrite(request:NextRequest) {
  const origin=new URL(applicationOrigin(request))
  if(process.env.OPEN_BACKUP_UI_CONSOLE_AUTH!=='true')throw new ConsoleAuthError('Console sign-in is not enabled.',404)
  if(request.headers.get('origin')!==origin.origin||request.headers.get('sec-fetch-site')==='cross-site')throw new ConsoleAuthError('Sign in from this Open Backup UI console.',403)
  if(origin.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(origin.hostname))throw new ConsoleAuthError('Use HTTPS or the loopback address to sign in.',400)
  return origin
}
function failure(err:unknown){
  return err instanceof ConsoleAuthError?json({error:err.message},err.status):json({error:'The console could not contact the configured VBR server.'},502)
}
export function GET(request:NextRequest) {
  if(process.env.OPEN_BACKUP_UI_CONSOLE_AUTH!=='true')return json({enabled:false,identity:null,source:null})
  try {
    const origin=new URL(applicationOrigin(request)), ticket=consoleTicket(request.cookies,origin), source=consoleSource()
    const identity=ticket && source?.url===ticket.state.sourceUrl && source.id===ticket.state.identity.sourceId ? ticket.state.identity : null
    return json({enabled:true,identity,source})
  }catch(err){return failure(err)}
}
export async function POST(request:NextRequest) {
  try{
    const origin=originForWrite(request)
    const parsed=consoleLogin.safeParse(await boundedJson(request,12000).catch(()=>null))
    if(!parsed.success)throw new ConsoleAuthError('Enter the credentials for the selected sign-in method.',400)
    const state=await authenticateConsole(parsed.data,origin), key=issueConsoleTicket(state,request.cookies)
    const result=json({identity:state.identity})
    result.cookies.set(consoleCookie(origin),key,{httpOnly:true,secure:origin.protocol==='https:',sameSite:'strict',path:'/',expires:new Date(state.identity.expiresAt)})
    return result
  }catch(err){return failure(err)}
}
export function DELETE(request:NextRequest) {
  try{
    const origin=originForWrite(request)
    releaseConsoleTicket(request.cookies,origin)
    const result=json({identity:null})
    result.cookies.set(consoleCookie(origin),'',{httpOnly:true,secure:origin.protocol==='https:',sameSite:'strict',path:'/',maxAge:0})
    return result
  }catch(err){return failure(err)}
}
