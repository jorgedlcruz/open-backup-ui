// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { configStore, vbrOrigin } from './config-store'
import { applicationOrigin } from './request-origin'
import { viewerCookie, viewerRoute } from '../vbr-viewer/access.cjs'
import { createViewerSessions, ViewerError } from '../vbr-viewer/connection'

const shared=globalThis as typeof globalThis & {vbrViewerSessions?:ReturnType<typeof createViewerSessions>}
export const viewerSessions=shared.vbrViewerSessions??=createViewerSessions(()=>{
  const source=configStore.getVbr()
  return source ? {id:source.id,url:vbrOrigin(source)} : null
})
export async function withViewer(request:NextRequest,action:(key:string,secure:boolean)=>Promise<NextResponse>|NextResponse) {
  try {
    const origin=new URL(applicationOrigin(request))
    if (!viewerRoute(origin,request.nextUrl.pathname,request.method,process.env.VBR_APPLICATION_VIEWER_ORIGIN)?.allow) throw new ViewerError('Not found.',404)
    if (!['HEAD','GET'].includes(request.method) && (request.headers.get('origin')!==origin.origin || request.headers.get('sec-fetch-site')==='cross-site'))
      throw new ViewerError('Open the application viewer to make this request.',403)
    const result=await action(request.cookies.get(viewerCookie)?.value||'',origin.protocol==='https:')
    result.headers.set('Cache-Control','private, no-store')
    return result
  } catch (error) {
    const known=error instanceof ViewerError
    return NextResponse.json({error:known?error.message:'The application viewer could not complete this request.'},{status:known?error.status:503,headers:{'Cache-Control':'private, no-store'}})
  }
}
