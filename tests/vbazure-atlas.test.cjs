// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)

const { azureAtlasSnapshot, azureAtlasPage } = require('../lib/vbazure/atlas.ts')
const { hrefFor, sessionHref, legacyAzureDetail } = require('../lib/vbazure/links.ts')
const { inspectionReport, inspectionCsv } = require('../lib/protection-inspection/export.ts')
const { inspectionDayComplete } = require('../lib/protection-inspection/model.ts')
const empty = { region: [], protection: [], pointState: [] }
const event = { at: '2026-12-19T05:00:00Z', kind: 'Snapshot', status: 'retained', policyId: 'classic', sessionId: 's1' }
const item = {
  id: 'virtualMachines:id1', name: 'VM-001', type: 'Virtual machine', region: 'West US 3', protection: ['Snapshot', 'Backup'],
  policyIds: ['sla'], pointsComplete: true, tasksComplete: true,
  points: [
    { ...event, id: 'snapshot' },
    { ...event, id: 'archive', policyId: 'sla', sessionId: 's2', kind: 'Archive', tier: 'Archive' },
    { ...event, id: 'uncertain', policyId: undefined, at: '2026-12-17T00:00:00Z', kind: 'Backup' },
    { ...event, id: 'old', at: '2026-11-25T23:59:59Z' },
  ],
  tasks: [{ ...event, id: 'task1', status: 'failed' }, { ...event, id: 'task2', policyId: 'sla', kind: 'Backup', status: 'success' }],
}
const inventory = {
  asOf: '2026-12-19T20:17:00Z', warnings: [],
  policies: [{ id: 'classic', name: 'Classic backup' }, { id: 'sla', name: 'Gold' }],
  objects: [item, { ...item, id: 'virtualMachines:id2', region: 'UK West', points: [], tasks: [], tasksComplete: false }],
}

test('Object Atlas scopes individual restore points by policy and protection and keeps appliance links in JSON and CSV', () => {
  const filters = { ...empty, job: ['sla'], protection: ['Archive'], region: ['West US 3'] }
  const snapshot = azureAtlasSnapshot(inventory, 'points', 7, filters)
  const page = azureAtlasPage(snapshot, filters, 0, 25)
  assert.equal(page.total, 1)
  const origin = 'https://console.example'
  const report = inspectionReport(page, filters, page.rows, origin)
  assert.equal(report.rows[0].cells.length, 7)
  const [point] = report.rows[0].cells[6].events
  assert.equal(point.id, 'archive')
  assert.equal(point.jobName, 'Gold')
  assert.equal(report.rows[0].href, origin + '/vbazure/objects/virtualMachines%3Aid1')
  assert.equal(point.jobHref, origin + '/vbazure/jobs/sla?session=s2')
  assert.equal(point.href, origin + '/vbazure/jobs/sla?session=s2&object=virtualMachines%3Aid1')
  assert.equal(point.pointHref, origin + '/vbazure/objects/virtualMachines%3Aid1?point=archive')
  const csv = inspectionCsv(report)
  assert.match(csv, /West US 3/)
  assert.match(csv, /vbazure\/jobs\/sla\?session=s2/)
  assert.doesNotMatch(csv, /\/vbr\//)
})

test('Object Atlas preserves incomplete days, historical policy membership and object-level session outcomes', () => {
  const snapshot = azureAtlasSnapshot(inventory, 'points', 7, empty)
  const scoped = azureAtlasPage(snapshot, { ...empty, job: ['classic'] }, 0, 25)
  assert.equal(scoped.total, 1)
  assert.equal(scoped.rows[0].events.length, 1)
  assert.equal(inspectionDayComplete(scoped.rows[0], '2026-12-17'), false)
  assert.equal(inspectionDayComplete(scoped.rows[0], '2026-12-16'), true)
  const monthly = azureAtlasSnapshot(inventory, 'points', 30, empty)
  assert.equal(monthly.rows[0].events.length, 4)
  assert.equal(azureAtlasPage(monthly, { ...empty, pointState: ['empty'] }, 0, 25).rows[0].id, 'virtualMachines:id2')
  const tasks = azureAtlasSnapshot(inventory, 'tasks', 7, empty)
  const failed = azureAtlasPage(tasks, { ...empty, status: ['warning', 'failed'] }, 0, 25)
  assert.equal(failed.total, 1)
  assert.equal(failed.rows[0].events.length, 2)
  assert.equal(failed.rows[0].events[0].taskId, 'task1')
  assert.equal(failed.rows[0].events[0].href,'/vbazure/jobs/classic?session=s1&object=virtualMachines%3Aid1&attempt=task1')
  const backups = azureAtlasSnapshot(inventory, 'tasks', 7, { ...empty, protection: ['Backup'] })
  assert.equal(azureAtlasPage(backups, { ...empty, status: ['failed'] }, 0, 25).total, 0)
  assert.equal(azureAtlasPage(backups, { ...empty, hide: ['empty', 'successOnly'] }, 0, 25).total, 0)
})

test('Azure record links, legacy bookmarks and list filters retain distinct destinations',()=>{
  const query = value=>new URLSearchParams(value)
  const data = {...inventory,objects:[{...item,resourceId:'id1'}],sessions:[{id:'s2',policyId:'sla'}]}
  assert.equal(legacyAzureDetail('objects',query('object=id1&point=a%2Bb'),data),'/vbazure/objects/virtualMachines%3Aid1?point=a%2Bb')
  assert.equal(legacyAzureDetail('objects',query('object=virtualMachines%3Aid1')),'/vbazure/objects/virtualMachines%3Aid1')
  assert.equal(legacyAzureDetail('jobs',query('policy=sla&session=s2&object=virtualMachines%3Aid1')),'/vbazure/jobs/sla?session=s2&object=virtualMachines%3Aid1')
  assert.equal(legacyAzureDetail('sessions',query('session=s2&days=30'),data),'/vbazure/jobs/sla?session=s2&days=30')
  assert.equal(legacyAzureDetail('sessions',query('session=deleted'),data),undefined)
  assert.equal(sessionHref('deleted'),'/vbazure/sessions?session=deleted')
  assert.equal(legacyAzureDetail('objects',query('policy=sla'),data),undefined)
  assert.equal(hrefFor('objects',{policy:'sla'}),'/vbazure/objects?policy=sla')
  assert.equal(hrefFor('sessions',{policy:'sla',days:'7'}),'/vbazure/sessions?policy=sla&days=7')
  assert.equal(hrefFor('atlas',{object:item.id}),'/vbazure/atlas?object=virtualMachines%3Aid1')
  assert.equal(hrefFor('jobs',{region:'UK West'}),'/vbazure/jobs?region=UK+West')
})

test('No retained points includes corrupted-only days and excludes incomplete history and mixed results', () => {
  const bad = { ...event, id: 'bad', status: 'failed', message: 'Corrupted' }
  const good = { ...event, id: 'good', status: 'retained' }
  const data = {
    ...inventory,
    warnings: ['Some restore points were unavailable.'],
    objects: [
      { ...item, id: 'corrupted', points: [bad] },
      { ...item, id: 'mixed', points: [good, bad] },
      { ...item, id: 'incomplete', points: [bad], pointsComplete: false },
    ],
  }
  const snapshot = azureAtlasSnapshot(data, 'points', 7, empty)
  const page = azureAtlasPage(snapshot, { ...empty, pointState: ['empty'] }, 0, 25)
  assert.deepEqual(page.rows.map(row => row.id), ['corrupted'])
  assert.equal(page.rows[0].events[0].status, 'failed')
  assert.deepEqual(page.warnings, data.warnings)
})
