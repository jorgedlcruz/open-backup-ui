// Open Backup UI v1.4.0
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { viewerCookie } from '@/lib/vbr-viewer/access.cjs'
import { ViewerError } from '@/lib/vbr-viewer/connection'
import { withViewer,viewerSessions } from '@/lib/server/vbr-viewer'
import { boundedJson } from '@/lib/server/mcp-http'
export const dynamic='force-dynamic'
const credentials=z.object({clientId:z.string().trim().min(1).max(256),clientSecret:z.string().min(1).max(4096)}).strict()

export function GET(request:NextRequest) {
  return withViewer(request,key=>{
    if(!key)return NextResponse.json({identity:null})
    try{return NextResponse.json({identity:viewerSessions.who(key)})}
    catch(error){if(error instanceof ViewerError && error.status===401)return NextResponse.json({identity:null});throw error}
  })
}
export function POST(request:NextRequest) {
  return withViewer(request,async(key,secure)=>{
    const input=credentials.safeParse(await boundedJson(request,8192).catch(()=>null))
    if(!input.success)throw new ViewerError('Enter the registered client ID and secret.',400)
    const session=await viewerSessions.connect(input.data.clientId,input.data.clientSecret,key)
    const response=NextResponse.json({identity:session.identity})
    response.cookies.set(viewerCookie,session.key,{httpOnly:true,sameSite:'strict',secure,path:'/api/vbr-viewer',expires:new Date(session.identity.expiresAt)})
    return response
  })
}
export function DELETE(request:NextRequest) {
  return withViewer(request,(key,secure)=>{
    viewerSessions.disconnect(key)
    const response=NextResponse.json({identity:null})
    response.cookies.set(viewerCookie,'',{httpOnly:true,sameSite:'strict',secure,path:'/api/vbr-viewer',maxAge:0})
    return response
  })
}
