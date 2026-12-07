// Open Backup UI v1.4.0
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { McpError } from './mcp-access'

// This private listener is independent of the public app proxy. A browser on a
// remote machine resolves 127.0.0.1 to its own host, even if its main app tunnel
// rewrites Host and forwarding headers. The listener serves only this handshake.
const ttl=90_000
const random=()=>randomBytes(32).toString('base64url')
const hash=(s:string)=>createHash('sha256').update(s).digest()
const valid=(s:unknown):s is string=>typeof s==='string' && /^[\w-]{43}$/.test(s)
type Challenge={origin:string;browser:string;cookie:Buffer;generation:number;expires:number;proof?:Buffer}
type Service={server:Server;port:number}
type Runtime={pending:Map<string,Challenge>;opening?:Promise<Service>;idle?:ReturnType<typeof setTimeout>}
const global=globalThis as typeof globalThis & {openBackupMcpConsole?:Runtime}
const runtime:Runtime=global.openBackupMcpConsole??={pending:new Map<string,Challenge>()}

function serve(request:IncomingMessage,response:ServerResponse) {
  const port=request.socket.localPort
  const id=request.url?.slice(1),entry=id && runtime.pending.get(id)
  const origin=request.headers.origin
  const finish=(status:number,body?:unknown)=>{
    response.writeHead(status,{'Cache-Control':'no-store','Content-Type':'application/json','X-Content-Type-Options':'nosniff',
      ...(entry && origin===entry.origin ? {'Access-Control-Allow-Origin':origin,'Vary':'Origin'} : {})})
    response.end(body===undefined ? undefined : JSON.stringify(body))
  }
  if (!entry || entry.expires<=Date.now() || !origin || origin!==entry.origin ||
    request.socket.localAddress!=='127.0.0.1' || request.socket.remoteAddress!=='127.0.0.1' ||
    request.headers.host!=='127.0.0.1:'+port ||
    Object.keys(request.headers).some(h=>h.startsWith('x-forwarded-') || h==='forwarded' || h==='via' || h==='cf-connecting-ip'))
    return finish(403)
  if (request.method==='OPTIONS') {
    if(request.headers['access-control-request-method']!=='POST') return finish(405)
    response.setHeader('Access-Control-Allow-Methods','POST')
    response.setHeader('Access-Control-Allow-Headers','Content-Type')
    response.setHeader('Access-Control-Allow-Private-Network','true')
    return finish(204)
  }
  if (request.method!=='POST' || !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type']||'')) return finish(415)
  let size=0
  const chunks:Buffer[]=[]
  request.on('error',()=>response.destroy())
  request.on('data',(chunk:Buffer)=>{
    size+=chunk.length
    if (size<=512) chunks.push(chunk)
    if (size>512 && !response.writableEnded) finish(413)
  })
  request.on('end',()=>{
    if (response.writableEnded) return
    let challenge:unknown
    try { challenge=JSON.parse(Buffer.concat(chunks).toString('utf8')).challenge } catch { return finish(400) }
    if (challenge!==id || entry.proof || entry.expires<=Date.now()) return finish(403)
    const proof=random()
    entry.proof=hash(proof)
    return finish(200,{proof:id+'.'+proof})
  })
}
async function listener() {
  if (!runtime.opening) {
    const opening=new Promise<Service>((resolve,reject)=>{
      const server=createServer(serve)
      server.headersTimeout=5_000
      server.requestTimeout=5_000
      server.maxConnections=64
      server.once('error',reject)
      server.listen(0,'127.0.0.1',()=>{
        server.unref()
        const address=server.address()
        if (!address || typeof address==='string') { server.close(); reject(new Error('Console listener unavailable.')); return }
        resolve({server,port:address.port})
      })
    })
    runtime.opening=opening
    opening.catch(()=>{if(runtime.opening===opening)runtime.opening=undefined})
  }
  const service=await runtime.opening
  clearTimeout(runtime.idle)
  runtime.idle=setTimeout(()=>{
    runtime.opening=undefined
    runtime.pending.clear()
    service.server.close()
    service.server.closeAllConnections()
  },ttl+1000)
  runtime.idle.unref()
  return service
}
export async function startConsoleChallenge(origin:string,browser:string,generation:number) {
  for (const [id,entry] of runtime.pending) if (entry.expires<=Date.now()) runtime.pending.delete(id)
  if (runtime.pending.size>=128) throw new McpError(429,'Console authorization is busy. Try again shortly.')
  const id=random(), cookie=random()
  runtime.pending.set(id,{origin,browser,generation,cookie:hash(cookie),expires:Date.now()+ttl})
  try {
    const {port}=await listener()
    return {cookie,url:'http://127.0.0.1:'+port+'/'+id,challenge:id}
  } catch { runtime.pending.delete(id); throw new McpError(503,'The private console listener could not start.') }
}
export function consumeConsoleProof(proof:unknown,cookie:string,browser:string,origin:string) {
  if (typeof proof==='string' && proof.length===87 && valid(cookie)) {
    const [id,secret]=proof.split('.'),entry=runtime.pending.get(id)
    if (valid(id) && valid(secret) && entry?.proof && entry.expires>Date.now() && entry.browser===browser &&
      entry.origin===origin && timingSafeEqual(entry.cookie,hash(cookie)) && timingSafeEqual(entry.proof,hash(secret))) {
      runtime.pending.delete(id)
      return entry.generation
    }
  }
  throw new McpError(403,'The local console authorization expired. Start it again.')
}
