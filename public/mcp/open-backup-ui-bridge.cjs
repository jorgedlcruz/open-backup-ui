#!/usr/bin/env node
// Open Backup UI v1.4.0
'use strict'
// Claude Desktop stdio client for the stateless JSON MCP endpoint.
const { once } = require('node:events')
const { PassThrough } = require('node:stream')

const requestLimit = 64 * 1024
const responseLimit = 3 * 1024 * 1024
const requestTimeoutMs = 120_000

class BridgeError extends Error {}

function connectionSettings() {
  let url
  try { url = new URL(process.env.OPEN_BACKUP_MCP_URL) } catch {}
  const loopback = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (!url || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
      !['/', '/api/mcp', '/api/mcp/'].includes(url.pathname) || url.username || url.password || url.search || url.hash) {
    throw new BridgeError('Set OPEN_BACKUP_MCP_URL to the HTTPS endpoint from Settings, or use HTTP on localhost.')
  }
  url.pathname = '/api/mcp'
  if (url.protocol === 'https:' && process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    throw new BridgeError('Enable TLS certificate verification. Use NODE_EXTRA_CA_CERTS for a private certificate authority.')
  }
  const token = process.env.OPEN_BACKUP_MCP_TOKEN?.trim()
  if (!/^obui_mcp_[A-Za-z0-9_-]{43}$/.test(token || '')) throw new BridgeError('Set OPEN_BACKUP_MCP_TOKEN to the client token issued in Settings.')
  return { url, token }
}

async function readReply(response) {
  if (!response.body || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel()
    throw new BridgeError('Expected a JSON response from Open Backup UI.')
  }
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > responseLimit) throw new BridgeError('The response exceeded the size limit. Request a smaller page.')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new BridgeError('Open Backup UI returned an invalid response.') }
}

async function writeMessage(message) {
  if (!process.stdout.write(JSON.stringify(message) + '\n')) await once(process.stdout, 'drain')
}

function failure(id, code, message) {
  return writeMessage({ jsonrpc: '2.0', id, error: { code, message } })
}

async function * inputLines() {
  // Claude Desktop forwards stdin.pipe() through its message port. Iterate our own
  // stream so the async iterator observes the same bytes as the forwarded pipe.
  const input = new PassThrough()
  process.stdin.once('error', error => input.destroy(error))
  process.stdin.pipe(input)
  let parts = [], size = 0
  for await (const chunk of input) {
    let start = 0
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start)
      const end = newline < 0 ? chunk.length : newline
      size += end - start
      if (size <= requestLimit) parts.push(chunk.subarray(start, end))
      if (newline < 0) break
      yield size <= requestLimit ? Buffer.concat(parts).toString('utf8') : null
      parts = []
      size = 0
      start = newline + 1
    }
  }
  if (size) yield size <= requestLimit ? Buffer.concat(parts).toString('utf8') : null
}

async function run() {
  const { url, token } = connectionSettings()
  let version
  // Read one bounded line at a time so a slow server also applies backpressure to stdin.
  for await (const line of inputLines()) {
    if (line === null) { await failure(null, -32600, 'MCP request exceeds 64 KiB.'); continue }
    if (!line.trim()) continue
    let request
    try { request = JSON.parse(line) }
    catch { await failure(null, -32700, 'Invalid JSON.'); continue }
    if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string' ||
        (request.id !== undefined && typeof request.id !== 'string' && !Number.isSafeInteger(request.id))) {
      await failure(null, -32600, 'Invalid MCP request.')
      continue
    }
    const notification = request.id === undefined
    try {
      const headers = { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
      if (version && request.method !== 'initialize') headers['MCP-Protocol-Version'] = version
      let response
      try {
        response = await fetch(url, { method: 'POST', headers, body: line, signal: AbortSignal.timeout(requestTimeoutMs), redirect: 'manual' })
      } catch {
        throw new BridgeError('Cannot reach Open Backup UI. Check the endpoint, network connection and certificate trust.')
      }
      if (!response.ok) {
        await response.body?.cancel()
        if (response.status === 401) throw new BridgeError('Open Backup UI rejected the token. Check its expiry and revocation status in Settings.')
        if (response.status === 403) throw new BridgeError('Access denied. Check the configured MCP origin and source permissions.')
        throw new BridgeError('Open Backup UI returned HTTP ' + response.status + '.')
      }
      if (notification) { await response.body?.cancel(); continue }
      const reply = await readReply(response)
      if (reply?.jsonrpc !== '2.0' || reply.id !== request.id || (!Object.hasOwn(reply, 'result') && !reply.error)) {
        throw new BridgeError('Open Backup UI returned an unexpected MCP response.')
      }
      if (request.method === 'initialize' && /^\d{4}-\d{2}-\d{2}$/.test(reply.result?.protocolVersion || '')) version = reply.result.protocolVersion
      await writeMessage(reply)
    } catch (error) {
      if (!notification) {
        // Stream errors may contain network details. Only our own messages are safe to pass on.
        const message = error instanceof BridgeError ? error.message : 'The MCP request could not be completed.'
        await failure(request.id, -32000, message)
      }
    }
  }
}

run().catch(error => { process.stderr.write((error instanceof BridgeError ? error.message : 'The MCP bridge stopped unexpectedly.') + '\n'); process.exitCode = 1 })
