// Open Backup UI v1.4.0
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText,file)

const { TIMELINE_DAY, TIMELINE_WINDOW, timelineBounds, timelineRows } = require('../lib/deployment-insights/timeline.ts')
const time = day => Date.parse('2026-12-'+day+'Z')
const run = (id, start, end, job = 'a') => ({ jobId: job, jobName: job, sessionId: id, start, end, result: null })
const from = time('01T10:31:00'), through = time('08T10:31:00')
const start = '2026-12-03T23:50:00Z', end = '2026-12-04T00:10:00Z'

test('timeline opens on latest complete UTC day, clamps day and two-hour navigation at the observation boundaries', () => {
  assert.equal(timelineBounds(from, through, null).start, time('07T00:00:00'))
  assert.equal(timelineBounds(from, through, {start:0,scale:'window'}).start, time('01T10:00:00'))
  assert.equal(timelineBounds(from, through, {start:through + TIMELINE_DAY,scale:'window'}).start, time('08T10:00:00'))
  assert.equal(timelineBounds(from, time('08T00:00:00'), {start:through,scale:'day'}).last, time('07T00:00:00'))
})

test('a cross-midnight actual spans both days; its configured start remains a single target, even with a projected end', () => {
  const calendar = { scheduled: [run(null,start,end)], actual: [run('1',start,end)] }
  const first = timelineRows(calendar,time('03T00:00:00'),TIMELINE_DAY,from,through,'')[0]
  assert.equal(first.scheduled[0].width,0)
  assert.equal(first.actual[0].end-first.actual[0].start,20*60000)
  const next = timelineRows(calendar,time('04T00:00:00'),TIMELINE_WINDOW,from,through,'')[0]
  assert.equal(next.actual[0].left,0)
  assert.ok(Math.abs(next.actual[0].width-100/12)<1e-8)
  assert.equal(next.actual[0].start,Date.parse(start))
  assert.deepEqual(next.scheduled,[])
})

test('events on boundaries, an unknown duration, and a filtered job do not fabricate activity in the adjacent window', () => {
  const at = '2026-12-04T12:00:00Z', hour = '2026-12-04T14:00:00Z'
  const calendar = { scheduled: [], actual: [
    run('earlier',start,at), run('open',at,null), run('next',hour,null), run('other',at,hour,'b'),
  ] }
  const rows = timelineRows(calendar,Date.parse(at),TIMELINE_WINDOW,from,through,'a')
  assert.equal(rows.length,1)
  assert.deepEqual(rows[0].actual.map(mark=>mark.run.sessionId),['open'])
  assert.equal(rows[0].actual[0].end,null)
  assert.equal(rows[0].actual[0].width,0)
})
