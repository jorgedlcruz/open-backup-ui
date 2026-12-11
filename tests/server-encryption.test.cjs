// Open Backup UI v1.5.0
const {test} = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module,file) => module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true},
}).outputText,file)

test('reuses only the application cipher key and reads existing credentials with the original scheme',t=>{
  const prior = process.env.ENCRYPTION_KEY
  process.env.ENCRYPTION_KEY = 'test-application-key'
  t.after(()=>{if (prior === undefined) delete process.env.ENCRYPTION_KEY; else process.env.ENCRYPTION_KEY = prior})
  const {encrypt,decrypt,LEGACY_DEFAULT_KEY} = require('../lib/server/encryption.ts')
  const derive = crypto.scryptSync.bind(crypto)
  const oldKey = derive(process.env.ENCRYPTION_KEY,'salt',32)
  const iv = Buffer.alloc(16,17)
  const encoder = crypto.createCipheriv('aes-256-cbc',oldKey,iv)
  const ciphertext = Buffer.concat([encoder.update('existing credential','utf8'),encoder.final()])
  const existing = iv.toString('hex')+':'+ciphertext.toString('hex')

  let derivations = 0
  t.mock.method(crypto,'scryptSync',(...args)=>{derivations++;return derive(...args)})
  assert.equal(decrypt(existing),'existing credential')
  const first = encrypt('new credential'), second = encrypt('new credential')
  assert.notEqual(first,second)
  assert.equal(decrypt(second),'new credential')
  assert.equal(derivations,1)

  for (const key of [LEGACY_DEFAULT_KEY,'unrelated-test-key']) {
    const custom = encrypt('other credential',key)
    assert.equal(decrypt(custom,key),'other credential')
  }
  assert.equal(derivations,5)
  const [encodedIV,encodedBody] = first.split(':')
  const decoder = crypto.createDecipheriv('aes-256-cbc',oldKey,Buffer.from(encodedIV,'hex'))
  assert.equal(Buffer.concat([decoder.update(Buffer.from(encodedBody,'hex')),decoder.final()]).toString('utf8'),'new credential')
})
