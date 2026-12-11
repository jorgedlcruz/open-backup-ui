// Open Backup UI v1.5.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, name) => mod._compile(ts.transpileModule(fs.readFileSync(name, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, name)
const { inspectionDates, selectInspection, inspectionCell, inspectionDayComplete, markInspectionDayIncomplete } = require('../lib/protection-inspection/model.ts')
const { inspectionJobOptions, inspectionTypeLabel } = require('../lib/protection-inspection/labels.ts')
const { inspectionObjectType } = require('../lib/protection-inspection/object-type.ts')
const { collectInspectionPages, inspectionReport, inspectionCsv } = require('../lib/protection-inspection/export.ts')

test('inspection identifies agent computers only with matching machine and backup evidence', () => {
  const object = {type:'Directory',name:'ad-01.example.test',platformName:'WindowsPhysical',backupId:'copy1'}
  const backup = {id:'copy1',jobType:'WindowsAgentBackup'}
  assert.equal(inspectionObjectType(object,backup),'Windows agent computer')
  assert.equal(inspectionObjectType({...object, platformName:'LinuxPhysical'}, {...backup, jobType:'LinuxAgentBackupServerPolicy'}),'Linux agent computer')
  assert.equal(inspectionObjectType(object, {...backup, id:'copy2'}),'Directory')
  assert.equal(inspectionObjectType(object, {...backup, jobType:'FileBackup'}),'Directory')
  assert.equal(inspectionObjectType(object),'Directory')
  assert.equal(inspectionObjectType({...object,platformName:'UnstructuredData'},backup),'Directory')
  assert.equal(inspectionObjectType({...object,name:'C:\\shared'},backup),'Directory')
  assert.equal(inspectionObjectType({...object,name:'shared',path:'C:\\shared'},backup),'Directory')
  assert.equal(inspectionObjectType({...object,type:'VM',platformName:'VMware'},backup),'VM')
  assert.equal(inspectionTypeLabel(key=>({'Agent computer':'Equipo con agente',Windows:'Windows'})[key], 'Windows agent computer'),'Equipo con agente (Windows)')
})

const asOf = '2026-01-02T01:23:45.000Z'
const job = { id: 'j1', name: 'Daily' }
const event = (id, at, jobId, extra = {}) => ({ id, at, jobId, status: 'retained', ...extra })
const snapshot = {
  mode: 'points', days: 7, asOf, inventoryComplete: true, warnings: [],
  rows: [
    { id: 'vm1', name: 'vm 1', type: 'VM', complete: true, jobs: [job, { id: 'j2', name: 'Hourly' }], events: [
      event('p2', '2026-01-01T08:55:00.000Z', 'j2'), event('p1', '2026-01-01T00:05:00.000Z', 'j1', {sizeBytes:0}),
      event('old', '2025-12-12T08:55:00.000Z', 'j1'),
    ] },
    { id: 'vm2', name: 'vm 2', type: 'VM', complete: false, jobs: [job], events: [] },
  ],
}

test('job option labels keep the full name searchable and distinguish duplicate and unavailable jobs', () => {
  const ids = [1, 2, 3, 4, 5].map(n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'))
  const longName = 'Windows - Backup from Physical AD - Branch 42'
  const jobs = [longName, 'Daily', 'Daily', ids[3]].map((name, i) => ({id: ids[i], name}))
  const translate = key => key === 'Unknown job' ? 'Tarea desconocida' : key
  const options = inspectionJobOptions(translate, jobs, [ids[4]])
  assert.deepEqual(options.map(option => option.value), ids)
  assert.deepEqual(options.map(option => option.searchText), ids)
  assert.deepEqual(options.map(option => option.label), [
    longName, 'Daily · 00000002', 'Daily · 00000003', 'Tarea desconocida · 00000004', 'Tarea desconocida · 00000005',
  ])
})

test('UTC calendar windows include the current day across year and leap-day boundaries', () => {
  for (const n of [7, 30]) {
    const days = inspectionDates(asOf, n)
    assert.equal(days.length, n)
    assert.equal(days.at(-1), '2026-01-02')
    assert.equal(days.length, new Set(days).size)
  }
  assert.ok(inspectionDates('2024-03-01T00:00:00.000Z', 7).includes('2024-02-29'))
})

test('session status selects rows across the window, preserves all outcomes and filters before pagination', async () => {
  const current = '2026-01-02T00:05:00Z', previous = '2026-01-01T00:05:00Z'
  const row = (id, events, extra={}) => ({ id, name:id, type:'VM', jobs:[job,{id:'j2',name:'Other job'}], complete:true, events, ...extra })
  const run = (id, status, when=current, jobId='j1') => event(id, when, jobId, { status })
  const data = { ...snapshot, mode:'tasks', rows:[
    row('a-empty', []), row('b-success', [run('s','success')]),
    row('c-mixed', [run('f','failed'),run('w','warning'),run('previous','success', previous)]),
    row('d-other-job', [run('other','warning',current,'j2'),run('old','warning','2025-12-01T00:05:00Z')]),
    row('e-warning', [run('w2','warning')]),
    row('f-unknown', [], {complete:false}),
    row('g-partial-success', [run('s2','success')],{complete:false,incompleteDates:['2026-01-01']}),
    row('h-no-job', [run('no-job','warning',current,null)]),
  ]}
  const filters = { job:'j1', status:['failed','warning'] }
  const pageAt = offset => selectInspection(data,filters,offset,1)
  assert.deepEqual(pageAt(0).rows.map(r=>r.id), ['c-mixed'])
  assert.deepEqual(pageAt(1).rows.map(r=>r.id), ['e-warning'])
  assert.equal(pageAt(0).total,2)
  assert.equal(pageAt(0).nextOffset,1)
  const onlyWarnings = selectInspection(data, { ...filters, status:'warning' })
  assert.deepEqual(onlyWarnings.rows.map(r=>r.id), ['c-mixed','e-warning'])
  assert.deepEqual(onlyWarnings.rows[0].events.map(e=>e.status), ['failed','warning','success'])
  const cell = selectInspection(data,{ ...filters, rowId:'c-mixed', evidenceDay:'2026-01-01' })
  assert.deepEqual(cell.rows[0].events.map(e=>e.id), ['previous'])
  const all = await collectInspectionPages(pageAt(1), async offset=>pageAt(offset))
  const report = inspectionReport(pageAt(0), filters, all.rows)
  assert.equal(report.total,2)
  assert.equal(report.rows[0].cells.find(c=>c.date==='2026-01-02').count,2)
  const hidden = hide => selectInspection(data,{job:'j1',hide}).rows.map(r=>r.id)
  assert.deepEqual(hidden(['empty','successOnly']), ['c-mixed','e-warning'])
  assert.ok(hidden('successOnly').includes('a-empty'))
  assert.ok(hidden('empty').includes('b-success'))
  assert.deepEqual(selectInspection(data,{job:'j1',status:'success',hide:'successOnly'}).rows.map(r=>r.id),['c-mixed','g-partial-success'])
  const jobs = { ...data, mode:'jobs', rows:data.rows.map(row=>({...row,type:'Backup'})) }
  assert.deepEqual(selectInspection(jobs,{job:['c-mixed','e-warning'],status:'failed'}).rows.map(r=>r.id), ['c-mixed'])
  assert.equal(selectInspection(snapshot,{status:'failed',hide:'empty'}).total,snapshot.rows.length)
})

test('hiding rows without classified sessions respects partial history, Other outcomes and combined filters', () => {
  const rows = [
    ['absent', [], true], ['incomplete', [], false], ['unclassified', ['other'], false],
    ['success', ['success'], false], ['mixed-success', ['success','other'], true],
    ['warning', ['warning','other'], false], ['failed', ['failed'], true], ['running', ['running'], false],
  ].map(([id, statuses, complete]) => ({
    id, name:id, type:'VM', jobs:[job], complete,
    events:statuses.map((status, index) => event(id+index, asOf, job.id, {status})),
  }))
  for (const mode of ['tasks','jobs']) {
    const data = {...snapshot, mode, rows}
    const visible = filters => selectInspection(data, filters).rows.map(row => row.id)
    assert.deepEqual(visible({hide:'empty'}), ['failed','mixed-success','running','success','warning'])
    assert.deepEqual(visible({hide:['successOnly','empty']}), ['failed','running','warning'])
    assert.deepEqual(visible({status:'other'}), ['mixed-success','unclassified','warning'])
    assert.deepEqual(visible({hide:'empty',status:'other'}), ['mixed-success','warning'])
    const page = selectInspection(data,{hide:['successOnly','empty'],rowId:'warning'})
    assert.equal(page.rows[0].complete,false)
    assert.deepEqual(page.rows[0].events.map(event=>event.status),['warning','other'])
    const day = selectInspection(data,{hide:'empty',rowId:'warning',evidenceDay:'2026-01-01'})
    assert.equal(day.total,1)
    assert.deepEqual(day.rows[0].events,[])
  }
})

test('filters use the workload name, object type and exact job and restrict events to that job', () => {
  const page = selectInspection(snapshot, {search:' VM 1 ', type:'VM', job:'j1'})
  assert.deepEqual(page.rows.map(row => row.id), ['vm1'])
  assert.deepEqual(page.rows[0].events.map(row => row.id), ['p1'])
  assert.deepEqual(page.facets.jobs.map(entry => entry.id), ['j1', 'j2'])
  assert.equal(selectInspection(snapshot, { type:'Computer' }).total, 0)
  assert.equal(selectInspection(snapshot, {rowId:'vm1',evidenceDay:'2026-01-02'}).rows[0].events.length, 0)
})

test('a workload matches any selected value within each facet and shows only those jobs’ evidence', () => {
  const first = snapshot.rows[0]
  const other = { id: 'j3', name: 'Archive' }
  const rows = [
    { ...first, jobs: [...first.jobs, other], events: [...first.events,
      event('archive', asOf, other.id), event('unattributed', asOf, undefined)] },
    { ...first, id: 'agent', name: 'VM agent', type: 'Computer', jobs: [job] },
    { ...first, id: 'share', name: 'VM share', type: 'File' },
    { ...first, id: 'db', name: 'Database' },
    { ...first, id: 'archived', name: 'VM archive', jobs: [other] },
  ]
  const page = selectInspection({ ...snapshot, rows }, { search: 'vm', job: ['j1','j2'], type: ['Computer','VM'] })
  assert.deepEqual(page.rows.map(row => row.id), ['vm1','agent'])
  assert.deepEqual(page.rows[0].events.map(record => record.id), ['p2','p1'])
  assert.equal(page.rows[0].complete, false)
  assert.deepEqual(page.facets.types, ['Computer','File','VM'])
  assert.equal(selectInspection({ ...snapshot, rows }, { job: [], type: [] }).total, rows.length)
})

test('job facets select exact job rows and retain runs for each selected job', () => {
  const rows = ['j1', 'j2', 'j3'].map(id => ({
    id, name: id, jobs: [], type: 'Backup', complete: true,
    events: [event('run-' + id, asOf, id, { status: 'success' })],
  }))
  const page = selectInspection({ ...snapshot, rows, mode: 'jobs' }, { job: ['j1', 'j3'] })
  assert.deepEqual(page.rows.map(row => row.events[0].id), ['run-j1', 'run-j3'])
})

test('mixed outcomes retain all records and surface the most severe result; unknown coverage stays distinct', () => {
  const events = [{status:'success'}, {status:'failed'}, {status:'warning'}]
  assert.deepEqual(inspectionCell(events, false), {count:3, state:'failed'})
  assert.deepEqual(inspectionCell([], true), {count:0, state:'empty'})
  assert.deepEqual(inspectionCell([], false), {count:0, state:'unknown'})
})

test('a dated gap affects only its UTC day across filtering, exports and MCP evidence', () => {
  const { inspectionMcpEvidence, inspectionMcpSummary } = require('../lib/protection-inspection/mcp.ts')
  const row = { ...snapshot.rows[0], events: [] }
  markInspectionDayIncomplete(row, '2026-01-01T23:55:00Z')
  markInspectionDayIncomplete(row, '2026-01-01T23:59:00Z')
  const data = { ...snapshot, mode: 'tasks', rows: [row], azureMembershipPending: true }
  const page = selectInspection(data, {})
  assert.equal(inspectionMcpSummary(page).azureMembershipPending, true)
  assert.deepEqual(inspectionMcpSummary(page).rows[0].incompleteDates, ['2026-01-01'])
  const cells = inspectionReport(page, {}, page.rows).rows[0].cells
  assert.deepEqual(cells.slice(-2).map(cell => [cell.state, cell.complete]), [['unknown', false], ['empty', true]])
  for (const [date, expected] of [['2026-01-01','unknown'], ['2026-01-02','empty']]) {
    const dayPage = selectInspection(data, { evidenceDay: date, rowId: row.id })
    assert.equal(inspectionMcpEvidence(dayPage, 0, 10).state, expected)
    assert.equal(inspectionMcpEvidence(dayPage, 0, 10).azureMembershipPending, true)
    assert.equal(dayPage.rows[0].complete, expected === 'empty')
  }
  assert.deepEqual(row.incompleteDates, ['2026-01-01'])
  markInspectionDayIncomplete(row)
  markInspectionDayIncomplete(row, '2026-01-02')
  assert.equal(inspectionDayComplete(row, '2025-12-31'), false)
  assert.equal(row.incompleteDates, undefined)
})

test('exports gather every matching page from the same observation, including earlier pages', async () => {
  const pageAt = offset => selectInspection(snapshot, {}, offset, 1)
  const {rows} = await collectInspectionPages(pageAt(1), async offset => pageAt(offset))
  const report = inspectionReport(pageAt(1), {}, rows)
  assert.equal(report.total, 2)
  const cell = report.rows[0].cells.find(cell => cell.date === '2026-01-01')
  assert.deepEqual(cell.events.map(e => e.id), ['p2','p1'])
  assert.equal(cell.count, 2)
  assert.equal(report.rows[1].cells[0].state, 'unknown')
  await assert.rejects(() => collectInspectionPages(pageAt(0), async offset => ({...pageAt(offset), asOf:'2026-01-03'})), /changed/)
  await assert.rejects(() => collectInspectionPages(pageAt(0), async offset => ({...pageAt(offset), rows:[]})), /Incomplete/)
})

test('unassigned tasks are scoped to candidate rows, dates and jobs, and exported once across pages', async () => {
  const { inspectionMcpEvidence } = require('../lib/protection-inspection/mcp.ts')
  const at = '2026-01-01T05:00:00.000Z'
  const task = {id:'task42', taskId:'task42', sessionId:'s42', jobId:'j1', at, status:'success', href:'/vbr/sessions/s42?task=task42'}
  const rows = snapshot.rows.map(row => ({ ...row, events: [], complete:false, incompleteDates:[at.slice(0,10)] }))
  const data = { ...snapshot, mode:'tasks', rows, unassignedTasks:[{event:task, candidateIds:['vm1','vm2']}] }
  const pageAt = offset => selectInspection(data, {}, offset, 1)
  assert.deepEqual(pageAt(1).unassignedTasks[0].candidateIds, ['vm2'])
  assert.equal(selectInspection(data, { job:'j2' }).unassignedTasks, undefined)
  assert.equal(selectInspection(data, { evidenceDay:'2026-01-02' }).unassignedTasks, undefined)
  const day = selectInspection(data, {rowId:'vm1', evidenceDay:'2026-01-01'})
  const evidence = inspectionMcpEvidence(day, 0, 10)
  assert.equal(evidence.state, 'unknown')
  assert.equal(evidence.total, 0)
  assert.deepEqual(evidence.unconfirmedMatches.tasks.map(item => item.taskId), ['task42'])
  const all = await collectInspectionPages(pageAt(1), async offset => pageAt(offset))
  const report = inspectionReport({...day, unassignedTasks:all.unassignedTasks}, {}, all.rows)
  assert.equal(report.unconfirmedTasks.length, 1)
  assert.deepEqual(report.unconfirmedTasks[0].candidateIds, ['vm1','vm2'])
  assert.equal(report.rows[0].cells[0].count, 0)
  assert.equal(inspectionCsv(report).split('\r\n').filter(line => line.includes('Unconfirmed workload match')).length, 1)
})

test('exports and MCP distinguish a computer task owner from its scheduled job run', () => {
  const { inspectionMcpEvidence } = require('../lib/protection-inspection/mcp.ts')
  const task = event('task', asOf, job.id, {status:'success', sessionId:'computer-run', jobSessionId:'policy-run', taskId:'task'})
  const row = {...snapshot.rows[0], events:[task]}
  const page = selectInspection({...snapshot, mode:'tasks', rows:[row]}, {rowId:row.id, evidenceDay:asOf.slice(0,10)})
  const report = inspectionReport(page, {}, page.rows)
  const csv = inspectionCsv(report).split('\r\n')
  const headers = csv[0].split(',').map(cell => cell.slice(1, -1))
  const fields = csv[1].split(',').map(cell => cell.slice(1, -1))
  assert.equal(fields[headers.indexOf('Job session ID')], 'policy-run')
  assert.equal(fields[headers.indexOf('Session ID')], 'computer-run')
  const exported = report.rows[0].cells[0].events[0]
  const evidence = inspectionMcpEvidence(page, 0, 10).events[0]
  for (const item of [exported, evidence]) {
    assert.equal(item.jobSessionId, 'policy-run')
    assert.equal(item.sessionId, 'computer-run')
    assert.equal(item.taskId, 'task')
  }
})

test('CSV preserves separate point IDs, empty cells, numeric zero, and quotes spreadsheet formulas safely', () => {
  const page = selectInspection(snapshot, {})
  const report = inspectionReport(page, {}, [{...page.rows[0],name:' =HYPERLINK("bad")'}, page.rows[1]])
  const csv = inspectionCsv(report)
  assert.match(csv, /"' =HYPERLINK\(""bad""\)"/)
  assert.match(csv, /"p1"/)
  assert.match(csv, /"p2"/)
  assert.match(csv, /"unknown",""/)
  assert.equal(csv.split('\r\n').length, 1 + 14 + 1)
})

test('exported job and object links reopen on the originating console', () => {
  const page = selectInspection(snapshot, {})
  const origin = 'https://backup-console.example'
  const row = { ...page.rows[0], href: '/vbr/protected-data/restore-points?objectId=vm1',
    events: [{ ...page.rows[0].events[0], href: '/vbr/jobs/j1?session=s1' }] }
  const report = inspectionReport(page, {}, [row], origin)
  assert.equal(report.rows[0].href, origin + row.href)
  assert.ok(inspectionCsv(report).includes(origin + '/vbr/jobs/j1?session=s1'))
})
