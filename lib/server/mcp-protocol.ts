// Open Backup UI v1.5.0
import { z } from 'zod'
import { APP_VERSION } from '../version'
import { callMcpTool, listMcpTools, McpCatalogError, type McpContext } from '../mcp/catalog'
import { McpError } from './mcp-access'
import { mcpHeaders } from './mcp-http'

export const supportedProtocols = ['2025-11-25','2025-06-18','2025-03-26'] as const
const idSchema = z.union([z.string().max(512),z.number().int()])
const messageSchema = z.object({ jsonrpc:z.literal('2.0'), id:idSchema.optional(), method:z.string().min(1).max(128), params:z.record(z.string(),z.unknown()).optional() })
const callSchema = z.object({name:z.string().min(1).max(100), arguments:z.record(z.string(),z.unknown()).optional()})
const initializeSchema = z.object({protocolVersion:z.string(), capabilities:z.record(z.string(),z.unknown()), clientInfo:z.object({name:z.string(),version:z.string()})})
const json = (body:unknown,status=200) => Response.json(body,{status,headers:mcpHeaders})
export const rpcError = (id:string|number|null,code:number,message:string,status=200) => json({jsonrpc:'2.0',id,error:{code,message}},status)

// Independent Next route bundles share a small concurrency budget for expensive reports.
const runtime = globalThis as typeof globalThis & {openBackupMcpCalls?:Map<string,number>}
const inFlight = runtime.openBackupMcpCalls ??= new Map<string,number>()
export async function handleMcpMessage(raw:unknown, context: McpContext, grantId:string) {
  const parsed = messageSchema.safeParse(raw)
  if (!parsed.success) return rpcError(null,-32600,'Invalid JSON-RPC request.',400)
  const {id,method,params} = parsed.data
  if (id === undefined) return new Response(null,{status:202,headers:mcpHeaders})
  const result = (value:unknown) => json({jsonrpc:'2.0',id,result:value})
  if (method === 'initialize') {
    const init = initializeSchema.safeParse(params)
    if (!init.success) return rpcError(id,-32602,'Invalid initialization parameters.')
    return result({protocolVersion:supportedProtocols.find(v=>v===init.data.protocolVersion) ?? supportedProtocols[0],
      capabilities:{tools:{listChanged:false}},serverInfo:{name:'open-backup-ui',version:APP_VERSION},
      instructions:'Query the backup views available to this access key. Tool results describe the data and coverage reported by the connected sources.'})
  }
  if (method === 'ping') return result({})
  if (method === 'tools/list') return result({tools:listMcpTools(context.sources)})
  if (method !== 'tools/call') return rpcError(id,-32601,'Method not found.')
  const call = callSchema.safeParse(params)
  if (!call.success) return rpcError(id,-32602,'Provide a tool name and a JSON arguments object.')
  const current = inFlight.get(grantId) || 0
  if (current >= 4 || Array.from(inFlight.values()).reduce((a,b) => a+b,0) >= 24) return rpcError(id,-32000,'Reports are busy. Retry shortly.',429)
  inFlight.set(grantId,current+1)
  try {
    const output = await callMcpTool(call.data.name,call.data.arguments ?? {},context)
    const text = JSON.stringify(output)
    if (!text || Buffer.byteLength(text) > 1024*1024) throw new McpError(413,'Narrow the query or request a smaller page.')
    return result({content:[{type:'text',text}]})
  } catch(error) {
    if (error instanceof McpCatalogError && (error.code === 'invalid_arguments' || error.code === 'unknown_tool')) return rpcError(id,-32602,error.message)
    const text = error instanceof McpError || error instanceof McpCatalogError ? error.message : 'The requested backup view is temporarily unavailable.'
    return result({isError:true,content:[{type:'text',text}]})
  } finally {
    const remaining = (inFlight.get(grantId) ?? 1) - 1
    if (remaining) inFlight.set(grantId,remaining)
    else inFlight.delete(grantId)
  }
}
