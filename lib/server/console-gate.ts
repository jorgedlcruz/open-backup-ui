// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { consoleCookie, consoleTicket } from './console-tickets'
import { configStore, vbrOrigin } from './config-store'
import { bindVbrApplication } from './vbr-application-request'

const pages:Record<string,string>={
  '/':'pulse','/dashboard':'pulse','/overview':'pulse',
  '/vbr':'lens','/vbr/dashboard':'lens','/vbr/lens':'lens','/vbr/lens/overview':'lens',
  '/vbr/lens/operations':'operations','/vbr/lens/capacity':'capacity',
  '/vbr/jobs':'jobs','/vbr/activity':'sessions','/vbr/sessions':'sessions',
  '/overview/history':'history','/vbr/protected-data':'workloads','/overview/workloads':'workloads',
  '/vbr/recovery-center':'recovery','/settings':'settings','/settings/data-sources':'settings',
}
const privateHeaders={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow','X-Content-Type-Options':'nosniff'}
const error=(message:string,status:number)=>NextResponse.json({error:message},{status,headers:privateHeaders})
function safeHeaders(request:NextRequest,origin:URL,path:string) {
  const headers=new Headers({host:origin.host,'x-forwarded-proto':origin.protocol.slice(0,-1),'x-pathname':path})
  for(const key of ['origin','sec-fetch-site','content-type','content-length','accept','accept-language','rsc']){
    const value=request.headers.get(key)
    if(value!==null)headers.set(key,value)
  }
  const name=consoleCookie(origin),cookie=request.cookies.get(name)?.value
  if(cookie && /^[A-Za-z0-9_-]{43}$/.test(cookie))headers.set('cookie',name+'='+cookie)
  return headers
}
export function consoleGate(request:NextRequest,origin:URL) {
  const path=request.nextUrl.pathname,method=request.method,read=method==='GET'||method==='HEAD'
  if(process.env.OPEN_BACKUP_UI_CONSOLE_AUTH!=='true') {
    return path.startsWith('/application-console/') ? error('Sign in to Open Backup UI.',404) : null
  }
  if(path==='/api/mcp')return null // The MCP transport verifies its own bearer credential.
  if(path.startsWith('/application-console/'))return error('Not found',404)
  const asset=/^\/(?:_next\/static|fonts|brand|images)\/[A-Za-z0-9_./%()[\]-]+\.(?:js|css|woff2?|ttf|ico|png|jpe?g|webp|svg)$/.test(path)||
    /^\/(?:favicon\.(?:ico|png)|icon-(?:192|512)\.png|apple-touch-icon\.png|logo\.webp)$/.test(path)
  if(read && asset && !/\.\.|%2e|%2f|%5c/i.test(path))return NextResponse.next()
  const candidate=consoleTicket(request.cookies,origin)
  const selected=candidate && configStore.getVbr()
  const session=candidate && selected?.id===candidate.state.identity.sourceId && vbrOrigin(selected)===candidate.state.sourceUrl ? candidate : null
  const isConnect=path==='/connect'&&read
  const isAuth=path==='/api/console/session' && (read||method==='POST'||method==='DELETE')
  if(!isConnect && !isAuth && !session) {
    if(path.startsWith('/api/')||!read)return error('Sign in to Open Backup UI.',401)
    // Next normalizes loopback hosts in middleware Location headers. The route
    // emits a relative redirect so the browser keeps its original cookie origin.
    return NextResponse.rewrite(new URL('/api/console/sign-in',request.url),{request:{headers:safeHeaders(request,origin,path)},headers:privateHeaders})
  }
  if(session?.state.identity.kind==='operator') {
    if(!read && (request.headers.get('sec-fetch-site')==='cross-site' || (request.headers.has('origin') && request.headers.get('origin')!==origin.origin)))return error('Open this operation from the signed-in console.',403)
    // Give existing operator views their configured source even in a fresh
    // browser. This synthetic selection is confined to this authenticated
    // request; cookies for another UI instance on the host are untouched.
    const headers=new Headers(request.headers)
    const names=new Set(['veeam_source_id','veeam_vbr_token_url'])
    const kept=(headers.get('cookie')||'').split(';').map(c=>c.trim()).filter(c=>c && !names.has(c.split('=',1)[0]))
    kept.push('veeam_source_id='+encodeURIComponent(session.state.identity.sourceId),'veeam_vbr_token_url='+encodeURIComponent(session.state.sourceUrl))
    headers.set('cookie',kept.join('; '))
    headers.set('x-pathname',path)
    headers.delete('x-console-scoped')
    const denied=bindVbrApplication(request,headers,session.state.identity.sourceId)
    if(denied)return denied
    return NextResponse.next({request:{headers},headers:privateHeaders})
  }
  const scopedApi=read && ['/api/console/records','/api/console/dashboard','/api/console/recovery'].includes(path)
    || method==='POST' && path==='/api/console/recovery'
  const view=read && Object.hasOwn(pages,path)?pages[path]:null
  if(!isAuth&&!isConnect&&!scopedApi&&!view)return error('Your VBR session does not grant access to this view or operation.',403)
  const headers=safeHeaders(request,origin,path)
  headers.set('x-console-scoped','1')
  const destination=new URL('/application-console/'+view,request.url)
  destination.search=request.nextUrl.search
  return view ? NextResponse.rewrite(destination,{request:{headers},headers:privateHeaders})
    : NextResponse.next({request:{headers},headers:privateHeaders})
}
