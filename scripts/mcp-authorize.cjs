// Open Backup UI v1.5.0
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

// This code authorizes Settings administration. MCP clients use separately issued access keys.
const directory = path.join(process.cwd(), 'data', 'mcp')
const code = randomBytes(32).toString('base64url')
const temporary = path.join(directory, randomUUID() + '.tmp')
const until = Date.now() + 10 * 60_000
fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
try {
  fs.writeFileSync(temporary, JSON.stringify({
    hash: createHash('sha256').update(code).digest('hex'), until,
  }), { flag: 'wx', mode: 0o600 })
  fs.renameSync(temporary, path.join(directory, 'admin.json'))
} finally {
  fs.rmSync(temporary, { force: true })
}
console.log('Enter this code in Settings → MCP. It expires in 10 minutes.\n\n' + code)
