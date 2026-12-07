// Open Backup UI v1.4.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
const fs = require('node:fs')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
}).outputText, file)
const { parseHorizonDate } = require('../lib/overview/recovery-horizon.ts')
const now = new Date('2026-11-30T01:23:45.678Z')
test('uses the inclusive UTC calendar day and caps today at the observation time', () => {
  assert.equal(parseHorizonDate('2024-02-29', now).through, '2024-02-29T23:59:59.999Z')
  assert.equal(parseHorizonDate('2026-11-30', now).through, now.toISOString())
})
test('rejects future, invalid and ambiguous dates', () => {
  for (const value of [null, '', '2026-12-01', '2026-02-29', '11/28/2026', '2026-00-11', '2026-11-30T00:00:00Z', '0000-01-01'])
    assert.equal(parseHorizonDate(value, now), null)
})
