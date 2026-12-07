// Open Backup UI v1.4.0
const fs = require('node:fs')
const path = require('node:path')
const {buildZip, verifyZip} = require('./package-source.cjs')

const root = path.resolve(__dirname, '..')
const project = 'https://github.com/jorgedlcruz/open-backup-ui'
const entryPoint = 'server/open-backup-ui-bridge.cjs'
const manifest = {
  manifest_version: '0.3',
  name: 'open-backup-ui',
  display_name: 'Open Backup UI',
  version: require('../package.json').version,
  description: 'Explore backup coverage, job results and active alarms in Claude.',
  long_description: 'Connect Claude Desktop to your Open Backup UI instance using its URL and a client token from Settings → MCP. Claude can read the Veeam sources selected for that token. This community project is maintained by Jorge de la Cruz.',
  // Claude derives the local extension identity from both name and author.name.
  author: {name: 'Open Backup UI', url: 'https://github.com/jorgedlcruz'},
  homepage: project,
  repository: {type: 'git', url: project + '.git'},
  support: project + '/issues',
  license: 'MIT',
  icon: 'icon.png',
  server: {
    type: 'node',
    entry_point: entryPoint,
    mcp_config: {
      command: 'node',
      args: ['${__dirname}/' + entryPoint],
      env: {
        OPEN_BACKUP_MCP_URL: '${user_config.url}',
        OPEN_BACKUP_MCP_TOKEN: '${user_config.token}',
      },
    },
  },
  tools_generated: true,
  user_config: {
    url: {type: 'string', title: 'Open Backup UI URL', description: 'Enter the app address or its /api/mcp endpoint. Use HTTPS on your network or HTTP on localhost.', required: true},
    token: {type: 'string', title: 'MCP client token', description: 'Generate a token in Open Backup UI under Settings → MCP.', required: true, sensitive: true},
  },
}

function textAsset(file) {
  return Buffer.from(fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n'))
}

function extensionEntries() {
  return [
    {name: 'manifest.json', content: Buffer.from(JSON.stringify(manifest, null, 2) + '\n')},
    {name: 'icon.png', content: fs.readFileSync(path.join(root, 'public/brand/open-backup-icon.png'))},
    {name: 'LICENSE', content: textAsset('LICENSE')},
    {name: entryPoint, content: textAsset('public/mcp/open-backup-ui-bridge.cjs')},
  ]
}

if (require.main === module) {
  const entries = extensionEntries()
  const archive = buildZip(entries)
  verifyZip(archive, entries)
  // A maintainer can sign this candidate before promoting it to the public download.
  const output = path.join(root, 'artifacts', 'open-backup-ui-' + manifest.version + '.unsigned.mcpb')
  fs.mkdirSync(path.dirname(output), {recursive: true})
  fs.writeFileSync(output, archive)
  console.log(output)
}

module.exports = {extensionEntries}
