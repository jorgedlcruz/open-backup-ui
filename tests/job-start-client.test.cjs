// Open Backup UI v1.5.0
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText.replace('"@/lib/utils/rate-limiter"', '"../utils/rate-limiter"'), file)
const { VeeamApiClient } = require('../lib/api/veeam-client.ts')
const { unconfirmedJobStart } = require('../lib/api/job-start.ts')

const jobId = '11111111-1111-4111-8111-111111111111'
const sessionId = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'
const endpoint = '/api/veeam/jobs/' + jobId
function mockVbr(t, reply, auth = () => Response.json({access_token:'fixture-token', expires_in:3600})) {
  const posts = []
  t.mock.method(global, 'fetch', async (url, options) => {
    const path = new URL(url, 'https://app.test').pathname
    if (path === '/api/veeam/auth') return auth()
    assert.equal(path, endpoint)
    assert.equal(options.method, 'POST')
    assert.equal(options.redirect, 'error')
    posts.push(JSON.parse(options.body))
    return reply()
  })
  return {client: new VeeamApiClient(), posts}
}

test('a single core start returns its session ID and preserves existing backup-copy options', async t => {
  const {client, posts} = mockVbr(t, () => Response.json({success:true, sessionId}))
  const payload = {performActiveFull:false, startChainedJobs:false, syncRestorePoints:'Latest'}
  assert.deepEqual(await client.startJob(jobId), {sessionId:sessionId.toLowerCase()})
  assert.deepEqual(await client.startJob(jobId, payload), {sessionId:sessionId.toLowerCase()})
  assert.deepEqual(posts, [{action:'start'}, {action:'start', requestPayload:payload}])
})

test('an accepted start can have no usable session ID', async t => {
  const replies = [{success:true}, {success:true, sessionId:'00000000-0000-0000-0000-000000000000'}, {success:true, sessionId:'https://elsewhere.test/'}]
  const {client, posts} = mockVbr(t, () => Response.json(replies.shift()))
  for (let i = 0; i < 3; i++) assert.deepEqual(await client.startJob(jobId), {})
  assert.equal(posts.length, 3)
})

test('a malformed success, uncertain server failure or broken connection never replays a start', async t => {
  for (const reply of [
    () => Response.json({id:sessionId}),
    () => new Response('<html>fixture proxy response</html>'),
    () => Response.json({error:'fixture internal detail', uncertain:true}, {status:502}),
    () => {throw new TypeError('fixture network error')},
  ]) {
    await t.test(async t => {
      const {client, posts} = mockVbr(t, reply)
      await assert.rejects(client.startJob(jobId), {message:unconfirmedJobStart, uncertain:true})
      assert.equal(posts.length, 1)
    })
  }
})

test('confirmed denials and preflight failures retain approved reasons and filter raw errors', async t => {
  const expected = [
    [403,'This account cannot start this job.'],
    [409,'A start request is already in progress. Check Sessions before trying again.'],
    [503,'VBR could not verify its API version. The start request was not sent.'],
    [400,'fixture internal detail','Could not start job'],
  ]
  for (const [status,error,publicMessage] of expected) {
    await t.test(error, async t => {
      const {client, posts} = mockVbr(t, () => Response.json({error, uncertain:false}, {status}))
      await assert.rejects(client.startJob(jobId), {message:publicMessage ?? error, uncertain:false})
      assert.equal(posts.length, 1)
    })
  }
  await t.test('failure to authenticate before sending a start', async t => {
    t.mock.method(console, 'error', () => {})
    const {client, posts} = mockVbr(t, () => assert.fail('Start must not be sent'), () => Response.json({error:'fixture auth detail'}, {status:401}))
    await assert.rejects(client.startJob(jobId), {message:'Could not start job', uncertain:false})
    assert.deepEqual(posts, [])
  })
})
