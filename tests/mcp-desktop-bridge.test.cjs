// Open Backup UI v1.5.0
const assert = require('node:assert/strict')
const http = require('node:http')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { once } = require('node:events')
const { createInterface } = require('node:readline')
const { test } = require('node:test')
const fs = require('node:fs')
const { extensionEntries } = require('../scripts/package-mcpb.cjs')
const { verifyZip } = require('../scripts/package-source.cjs')

const bridge = path.join(__dirname, '../public/mcp/open-backup-ui-bridge.cjs')
const token = 'obui_mcp_' + randomBytes(32).toString('base64url')
const rpc = (id, method, params = {}) => JSON.stringify({ jsonrpc: '2.0', id, method, params })

async function execute(url, lines, otherEnv = {}) {
  const child = spawn(process.execPath, [bridge], {
    env: { ...process.env, OPEN_BACKUP_MCP_URL: url, OPEN_BACKUP_MCP_TOKEN: token, ...otherEnv },
    windowsHide: true, timeout: 15_000,
  })
  let stdout = '', stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  const closed = once(child, 'close')
  child.stdin.end(lines.join('\n') + '\n')
  const [code] = await closed
  assert.ok(!stdout.includes(token) && !stderr.includes(token))
  return { code, stderr, replies: stdout.trim() ? stdout.trim().split('\n').map(line => JSON.parse(line)) : [] }
}

async function localEndpoint(t, respond) {
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const message = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    respond(req, res, message)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  return 'http://127.0.0.1:' + server.address().port + '/api/mcp'
}

test('Desktop stdio initializes, negotiates the HTTP protocol and calls a tool on the configured endpoint', async t => {
  const seen = []
  const url = await localEndpoint(t, (req, res, message) => {
    seen.push({ method: message.method, verb: req.method, path: req.url, auth: req.headers.authorization === 'Bearer ' + token,
      protocol: req.headers['mcp-protocol-version'], accept: req.headers.accept })
    if (message.id === undefined) { res.writeHead(202); res.end(); return }
    const result = message.method === 'initialize' ? { protocolVersion: '2025-11-25' } : { content: [{ type: 'text', text: '3 jobs' }] }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }))
  })
  const run = await execute(url, [
    rpc(1, 'initialize', { protocolVersion: '2026-07-28' }),
    rpc(undefined, 'notifications/initialized'), rpc('jobs', 'tools/call', { name: 'list_jobs' }),
  ])
  assert.equal(run.code, 0)
  assert.equal(run.stderr, '')
  assert.deepEqual(run.replies.map(reply => reply.id), [1, 'jobs'])
  assert.equal(run.replies[1].result.content[0].text, '3 jobs')
  assert.deepEqual(seen.map(record => record.protocol), [undefined, '2025-11-25', '2025-11-25'])
  assert.deepEqual(seen.map(record => record.method), ['initialize','notifications/initialized','tools/call'])
  assert.ok(seen.every(record => record.verb === 'POST' && record.path === '/api/mcp' && record.auth && record.accept.includes('text/event-stream')))
})

test('unsafe client endpoints and invalid credentials fail locally', async () => {
  for (const url of ['http://example.com/api/mcp', 'https://u:pw@example.com/api/mcp', 'https://example.com/api/mcp?x=1', 'https://example.com/api/settings/mcp']) {
    const result = await execute(url, [])
    assert.equal(result.code, 1)
    assert.match(result.stderr, /OPEN_BACKUP_MCP_URL/)
    assert.deepEqual(result.replies, [])
  }
  assert.match((await execute('https://example.com/api/mcp', [], { NODE_TLS_REJECT_UNAUTHORIZED: '0' })).stderr, /certificate verification/)
  assert.match((await execute('http://localhost/api/mcp', [], { OPEN_BACKUP_MCP_TOKEN: '' })).stderr, /OPEN_BACKUP_MCP_TOKEN/)
})

test('the downloadable extension contains the current bridge, branding and two setup fields', () => {
  const entries = extensionEntries()
  const download = fs.readFileSync(path.join(__dirname, '../public/mcp/open-backup-ui.mcpb'))
  // Official MCPB signing appends a detached signature after the ZIP payload.
  // This test checks the packaged files. Publisher verification belongs to the signer and client.
  const signature = download.lastIndexOf('MCPB_SIG_V1')
  const payload = signature < 0 ? download : download.subarray(0, signature)
  verifyZip(payload, entries)
  const manifest = JSON.parse(entries.find(entry => entry.name === 'manifest.json').content)
  assert.equal(manifest.name, 'open-backup-ui')
  assert.equal(manifest.version, require('../package.json').version)
  assert.equal(manifest.author.name, 'Open Backup UI')
  assert.deepEqual(Object.keys(manifest.user_config).sort(), ['token', 'url'])
  assert.equal(manifest.user_config.token.sensitive, true)
  assert.equal(manifest.server.mcp_config.env.OPEN_BACKUP_MCP_TOKEN, '${user_config.token}')
  assert.equal(manifest.server.mcp_config.env.OPEN_BACKUP_MCP_URL, '${user_config.url}')
  assert.deepEqual(manifest.server.mcp_config.args, ['${__dirname}/' + manifest.server.entry_point])
  assert.ok(entries.some(entry => entry.name === manifest.server.entry_point))
})

test('the extension accepts an app address or MCP endpoint and always calls /api/mcp', async t => {
  const paths = []
  const endpoint = await localEndpoint(t, (req, res, message) => {
    paths.push(req.url)
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({jsonrpc: '2.0', id: message.id, result: {tools: []}}))
  })
  for (const url of [new URL(endpoint).origin, endpoint, endpoint + '/']) {
    const run = await execute(url, [rpc(1, 'tools/list')])
    assert.deepEqual(run.replies[0]?.result, {tools: []})
  }
  assert.deepEqual(paths, ['/api/mcp', '/api/mcp', '/api/mcp'])
})

test('Claude Desktop can initialize and discover tools while its message-port stdin remains open', async t => {
  const endpoint = await localEndpoint(t, (req, res, message) => {
    assert.equal(req.headers.authorization, 'Bearer ' + token)
    if (message.id === undefined) { res.writeHead(202); res.end(); return }
    const result = message.method === 'initialize'
      ? {protocolVersion: '2025-11-25', capabilities: {tools: {}}, serverInfo: {name: 'fixture', version: '1'}}
      : {tools: [{name: 'list_jobs'}]}
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({jsonrpc: '2.0', id: message.id, result}))
  })
  // The built-in Node host forwards stream methods to a virtual Readable while
  // process.stdin itself keeps its native async iterator and stream state.
  const host = `
    const { Readable } = require('node:stream')
    const input = new Readable({ read() {} })
    for (const name of ['read', 'push', 'unshift', 'pause', 'resume', 'pipe', 'unpipe', 'on', 'once',
      'removeListener', 'removeAllListeners', 'setEncoding', 'destroy', 'isPaused']) {
      process.stdin[name] = input[name].bind(input)
    }
    for (const name of ['readableHighWaterMark', 'readableLength', 'destroyed']) {
      Object.defineProperty(process.stdin, name, {get: () => input[name], configurable: true})
    }
    process.on('message', line => input.push(line + '\\n'))
    require(process.argv[1])
  `
  const child = spawn(process.execPath, ['-e', host, bridge], {
    env: {...process.env, OPEN_BACKUP_MCP_URL: endpoint, OPEN_BACKUP_MCP_TOKEN: token},
    windowsHide: true, timeout: 8000, stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
  })
  t.after(() => child.kill())
  const replies = createInterface({input: child.stdout})[Symbol.asyncIterator]()
  async function response() {
    const line = await replies.next()
    assert.equal(line.done, false, 'The extension host closed without a response')
    return JSON.parse(line.value).result
  }
  child.send(rpc(0, 'initialize', {protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {name: 'Claude', version: '1'}}))
  assert.equal((await response()).serverInfo.name, 'fixture')
  child.send(rpc(undefined, 'notifications/initialized'))
  child.send(rpc(1, 'tools/list'))
  assert.deepEqual((await response()).tools, [{name: 'list_jobs'}])
  assert.equal(child.stdin.writableEnded, false)
})

test('redirects, revoked keys, mismatched replies and oversized messages produce bounded errors', async t => {
  const seen = []
  const url = await localEndpoint(t, (req, res, message) => {
    seen.push({ method: message.method, path: req.url })
    if (message.method === 'redirect') res.writeHead(307, { Location: '/other' })
    else if (message.method === 'expired') res.writeHead(401)
    else res.writeHead(200, { 'Content-Type': 'application/json' })
    if (message.method === 'tooLarge') res.end('x'.repeat(3 * 1024 * 1024 + 1))
    else if (message.method === 'wrongId') res.end(JSON.stringify({ jsonrpc: '2.0', id: -99, result: {} }))
    else res.end('untrusted server message ' + token)
  })
  const run = await execute(url, ['x'.repeat(65 * 1024), '{', rpc(1,'redirect'),rpc(2,'expired'),rpc(3,'wrongId'),rpc(4,'tooLarge')])
  assert.equal(run.code, 0)
  assert.equal(run.stderr, '')
  assert.deepEqual(seen.map(record => record.method), ['redirect','expired','wrongId','tooLarge'])
  assert.ok(seen.every(record => record.path === '/api/mcp'))
  assert.deepEqual(run.replies.map(reply => reply.id), [null, null, 1, 2, 3, 4])
  assert.deepEqual(run.replies.slice(0,2).map(reply => reply.error.code), [-32600, -32700])
  for (const [index, pattern] of [/307/, /expiry/, /unexpected/, /size limit/].entries()) {
    assert.match(run.replies[index + 2].error.message, pattern)
  }
})
