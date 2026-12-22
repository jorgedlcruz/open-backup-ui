// Open Backup UI v1.6.0
import { once } from 'node:events'
import { request } from 'node:https'
import { connect } from 'node:tls'
import type { IncomingMessage } from 'node:http'
import { isIP } from 'node:net'
import { instant, number, record } from '../vbazure/collect'
import { AzureSourceError } from './vbazure'

type Row=Record<string,unknown>
type Item={path:string;type:'File'|'Folder'}
type Context={link:Row;session:string;pointTime?:string;items:Item[]}
const error=(message:string)=>new AzureSourceError(message,502)
const invalid=()=>error('The Veeam file recovery worker returned an unexpected response. Refresh the session.')
const missing=()=>new AzureSourceError('The selected files could not be matched to this restore point. Refresh the folder and check your cart.',409)

export function workerAddress(link:Row) {
  if (!link.url) throw new AzureSourceError('The worker link is unavailable. Refresh this session or start a new file recovery session.',409)
  if (typeof link.url!=='string' || !URL.canParse(link.url)) throw invalid()
  const url=new URL(String(link.url))
  const pin=String(link.thumbprint).replace(/:/g,'').toLowerCase()
  if (url.protocol!=='https:' || url.port || url.username || url.password || url.hash ||
      !url.searchParams.get('token') || !/^\/[a-zA-Z0-9_-]+\/$/.test(url.pathname) ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(pin)) throw invalid()
  return {url,pin}
}

// The worker is a separate HTTPS service with its own short-lived certificate.
// Pin it to the fresh appliance response before sending any request or cookie.
function workerClient(link:Row,session:string,signal:AbortSignal) {
  const {url,pin}=workerAddress(link)
  const cookies=new Map<string,string>()
  let xsrf=''
  async function send(resource:string,body?:Row):Promise<IncomingMessage> {
    const target=resource ? new URL(resource,url) : url
    if (target.origin!==url.origin || !target.pathname.startsWith(url.pathname)) throw invalid()
    signal.throwIfAborted()
    const host=url.hostname
    const socket=connect({host,port:443,servername:isIP(host)?undefined:host,rejectUnauthorized:false})
    socket.setTimeout(60_000,()=>socket.destroy(error('The recovery worker timed out.')))
    try {
      await once(socket,'secureConnect',{signal})
      const cert=socket.getPeerCertificate()
      const fingerprint=pin.length===40 ? cert.fingerprint : cert.fingerprint256
      if (fingerprint?.replace(/:/g,'').toLowerCase()!==pin) throw error('The recovery worker certificate changed. Reopen the recovery session.')
      const headers:Record<string,string>={'Connection':'close','Accept-Encoding':'identity'}
      if (resource) {
        headers['Cookie']=Array.from(cookies,([name,value])=>name+'='+value).join('; ')
        headers['Session-Id']=session
        headers['X-Xsrf-Token']=xsrf
        headers['Content-Type']='application/json'
      }
      const response=await new Promise<IncomingMessage>((resolve,reject)=>{
        const req=request(target,{createConnection:()=>socket,method:body?'POST':'GET',headers,signal},resolve)
        req.on('error',reject)
        req.end(body?JSON.stringify(body):undefined)
      })
      if (response.statusCode!==200) {
        response.destroy()
        if (response.statusCode===404 || response.statusCode===410) {
          throw new AzureSourceError('The file browser is no longer available. Refresh the session or reopen the restore point.',409)
        }
        throw error('The Azure file recovery worker rejected the request (HTTP '+response.statusCode+').')
      }
      for (const cookie of response.headers['set-cookie']??[]) {
        const pair=cookie.split(';')[0],i=pair.indexOf('=')
        if (i>0) cookies.set(pair.slice(0,i),pair.slice(i+1))
      }
      return response
    } catch (err) {
      socket.destroy()
      const code=record(err).code
      if (code==='ENOTFOUND' || code==='EAI_AGAIN') {
        throw error('Open Backup UI could not resolve the temporary worker hostname. Refresh the session. If it has closed, start file recovery again.')
      }
      throw err
    }
  }
  async function read(resource:string,body?:Row) {
    const response=await send(resource,body)
    const chunks:Buffer[]=[]
    let length=0
    for await (const chunk of response) {
      length+=chunk.length
      if (length>12*1024*1024) throw invalid()
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
  }
  return {
    async open() {
      const html=await read('')
      if (html.match(/name=["']session-id["']\s+content=["']([^"']+)["']/i)?.[1]!==session) throw invalid()
      const token=record(JSON.parse(await read('Antiforgery/Token'))).token
      if (typeof token!=='string'||!token) throw invalid()
      xsrf=token
    },
    async call(action:string,body?:Row) {
      const data=record(JSON.parse(await read('FileLevelRestore/'+action,body)))
      if (data.success!==true) throw invalid()
      return data
    },
    download(key:string) {
      return send('session/'+session+'/FileLevelRestore/Download?'+new URLSearchParams({key}))
    },
  }
}

type Call=(action:string,body?:Row)=>Promise<Row>
const pageSize=1000
async function list(call:Call,location?:Row) {
  const items:Row[]=[]
  for (;;) {
    const page=await call(location?'GetContent':'GetFileRestoreList',
      {count:pageSize,skip:items.length,...(location?{location}:{})})
    if (!Array.isArray(page.data) || typeof page.total!=='number' || !Number.isSafeInteger(page.total) || page.total<0) throw invalid()
    items.push(...page.data.map(record))
    if (items.length===page.total) return items
    if (!page.data.length || items.length>page.total || items.length>100_000) throw invalid()
  }
}

function workerPath(path:string) {
  // The worker expects "C:" at the root of a Windows drive. The leading
  // slash in a Linux path is significant, including "/" itself.
  return path.replaceAll('\\','/').replace(/^([a-z]:|Volume\d+)\/$/i,'$1')
}

async function workerPoint(call:Call,pointTime?:string) {
  const available=await call('GetAvailableRestorePoints')
  if (!pointTime || !Array.isArray(available.data)) throw missing()
  const points=available.data.map(record).filter(row=>instant(row.creationDate)===pointTime)
  if (points.length!==1 || typeof points[0].id!=='string' || !points[0].id) throw missing()
  return points[0].id
}

function workerItem(row:Row,parent:string,point:string) {
  if (row.restorePointId!==point || typeof row.isLeaf!=='boolean' || typeof row.name!=='string' ||
      typeof row.path!=='string' || workerPath(row.path)!==parent ||
      (row.type!=null && typeof row.type!=='string')) throw invalid()
  const name=row.name+(row.type??'')
  const type=row.isLeaf ? 'File' : 'Folder'
  const drive=/^(?:[a-z]:|Volume\d+)$/i
  let path:string
  if (!parent && !row.isLeaf && (name==='/' || drive.test(name))) {
    path=name==='/' ? '/' : name+'\\'
  } else {
    if (!name || name==='.' || name==='..' || /[\\/\x00-\x1f]/.test(name)) throw invalid()
    path=parent.replace(/\/$/,'')+'/'+name
    if (!path.startsWith('/')) path=path.replaceAll('/','\\')
  }
  if (path.length>32767) throw invalid()
  return {name,path,type,size:row.isLeaf ? number(row.size) : undefined,modified:instant(row.lastModified)}
}

// Only expose metadata for this page of the session's mounted point. The
// worker session cookie, access URL and portal identifiers stay server-side.
export async function workerPage(call:Call,pointTime:string|undefined,path:string,offset:number,limit:number) {
  const restorePointId=await workerPoint(call,pointTime)
  const parent=workerPath(path)
  const {data,total}=await call('GetContent',{location:{path:parent || null,restorePointId},skip:offset,count:limit})
  if (!Array.isArray(data) || typeof total!=='number' || !Number.isSafeInteger(total) || total<0 ||
      data.length>limit || (data.length ? offset+data.length>total : offset<total)) throw invalid()
  const items=data.map(value=>workerItem(record(value),parent,restorePointId))
  return {items,offset,limit,total,hasMore:offset+items.length<total}
}

export async function browseWorker(context:Omit<Context,'items'>,path:string,offset:number,limit:number,signal?:AbortSignal) {
  const worker=workerClient(context.link,context.session,signal??AbortSignal.timeout(60_000))
  await worker.open()
  return workerPage(worker.call,context.pointTime,path,offset,limit)
}

// A worker list can also be open in Veeam. Resolve exact rows, never send
// fileIds:null (all), and never clear an existing list owned by the operator.
export async function prepareArchive(call:Call,items:Item[],pointTime?:string) {
  const enabled=await call('EnabledDownload')
  if (!enabled.enabled || !enabled.support) throw new AzureSourceError('Downloads are disabled on this Azure recovery worker.',403)
  const restorePointId=await workerPoint(call,pointTime)
  function match(rows:Row[],item:Item) {
    const target=workerPath(item.path)
    return rows.filter(row=>row.restorePointId===restorePointId && row.isLeaf===(item.type==='File') &&
      typeof row.name==='string' && typeof row.path==='string' &&
      workerPath(row.path.replace(/\/$/,'')+'/'+row.name+(row.type??''))===target)
  }
  const existing=await list(call)
  const folders=new Map<string,Item[]>()
  for (const item of items) {
    if (match(existing,item).length) continue
    const file=workerPath(item.path)
    const parent=file.slice(0,file.lastIndexOf('/')) || '/'
    folders.set(parent,[...folders.get(parent)??[],item])
  }
  const add:Row[]=[]
  for (const [path,selection] of folders) {
    const rows=await list(call,{path,restorePointId})
    for (const item of selection) {
      const found=match(rows,item)
      if (found.length!==1) throw missing()
      add.push(found[0])
    }
  }
  if (add.length) await call('AddFilesToRestoreList',{items:add})
  const selected=add.length?await list(call):existing
  const fileIds=items.map(item=>{
    const found=match(selected,item)
    if (found.length!==1 || typeof found[0].id!=='string' || !found[0].id) throw missing()
    return found[0].id
  })
  if (!fileIds.length || new Set(fileIds).size!==items.length) throw missing()
  const {key}=await call('DownloadList',{fileIds})
  if (typeof key!=='string'||!key) throw invalid()
  return key
}

export async function downloadAzureArchive(context:Context,signal:AbortSignal,release:()=>void) {
  const worker=workerClient(context.link,context.session,signal)
  await worker.open()
  const key=await prepareArchive(worker.call,context.items,context.pointTime)
  const archive=await worker.download(key)
  const chunks=archive[Symbol.asyncIterator]()
  const head:Buffer[]=[]
  let length=0
  try {
    while (length<4) {
      const {value,done}=await chunks.next()
      if (done) throw invalid()
      head.push(value)
      length+=value.length
    }
    if (Buffer.concat(head,4).readUInt32LE()!==0x04034b50) throw error('The Azure worker did not return a recovery ZIP.')
  } catch (err) {archive.destroy();throw err}
  return new ReadableStream<Uint8Array>({
    start(controller){for (const chunk of head) controller.enqueue(chunk)},
    async pull(controller){
      try {
        const {value,done}=await chunks.next()
        if (done) {release();controller.close()}
        else controller.enqueue(value)
      } catch {release();controller.error(error('The recovery download was interrupted.'))}
    },
    cancel(){archive.destroy();release()},
  })
}
