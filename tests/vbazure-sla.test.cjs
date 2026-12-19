// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)

const { collectSlaReport, readSlaInstances, slaDates, slaFindings } = require('../lib/vbazure/sla.ts')
const asOf = '2026-12-19T00:15:00.000Z'
const snapshot = { daily:{scheduleEnabled:true} }
const point = { from:'2026-12-18',to:'2026-12-18',status:'MetSla',achievedSlaPercent:100,ProcessedObjects:1 }
const missed = { ...point,from:'2026-12-13',to:'2026-12-13',status:'MissedSla',achievedSlaPercent:95.83 }
function fixture(path, query) {
  const page = (...results) => ({results,totalCount:results.length})
  if (path.endsWith('/virtualMachines')) return page({id:'a',name:'Finance',slaPolicyTemplateId:'t',isEnabled:true})
  if (path.endsWith('/slaReport')) return page({id:'a',backupSlaReport:{status:'MetSla',achievedSlaPercent:100},
    archiveSlaReport:{status:'NotExecuted'},snapshotSlaReport:{status:'MetSla',achievedSlaPercent:100}})
  if (path.endsWith('/slaTemplate')) return page({id:'t',name:'Gold',slaConfiguration:{
    snapshot,backup:{...snapshot,archive:{scheduleEnabled:false}},threshold:{metTargetAbove:97},
  }})
  if (path.endsWith('/slaTimeSeries/a')) return query.ScheduleType === 'Backup'
    ? [point,missed,{...missed,from:'2026-12-11',to:'2026-12-11'},{...point,from:'2026-12-19',to:'2026-12-19'}]
    : [{...point,from:'2026-12-12'}]
  if (path.includes('/slaInstances/a?')) return {items:[{instanceId:'vm-123',instanceName:'Fin-01',
    status:'MetSla',achievedSlaPercent:99.4,planned:168,successful:167,missed:1}]}
  throw new Error('Unexpected resource')
}

test('SLA Radar preserves the current result, missed periods and VM compliance independently', async () => {
  const calls = []
  const report = await collectSlaReport(async (path,query) => {
    calls.push(path)
    return fixture(path,query)
  },7,asOf)
  assert.deepEqual(report.warnings,[])
  assert.equal(report.dates[0],'2026-12-12')
  assert.equal(report.dates.at(-1),'2026-12-18')
  assert.deepEqual(report.schedules.map(row=>row.kind),['Backup','Snapshot'])
  const [backup,weekly] = report.schedules
  assert.equal(backup.target,97)
  assert.equal(backup.current,'MetSla')
  assert.equal(backup.percent,100)
  assert.deepEqual(backup.periods.map(p=>p.status),['MissedSla','MetSla'])
  assert.equal(backup.periods[0].processed,1)
  assert.equal(backup.instances[0].status,'MetSla')
  assert.equal(backup.instances[0].missed,1)
  assert.ok(slaFindings(backup).includes('Missed period'))
  assert.ok(!slaFindings(backup).includes('VM below SLA'))
  assert.equal(weekly.periods.length,1)
  assert.equal(weekly.periods[0].from,'2026-12-12')
  assert.ok(!calls.some(path=>path.includes('Archive')))
  assert.equal(calls.filter(path=>path.includes('slaInstances')).length,2)
})

test('SLA uses the full selected window even with limited series, and sends repeated instance filters', async () => {
  const dates = slaDates('2027-01-02T23:00:00Z',30)
  assert.equal(dates[0],'2026-12-03')
  assert.equal(dates.at(-1),'2027-01-01')
  const queries = []
  const read = async (path,query) => {
    if (path.includes('/slaInstances/')) queries.push(new URL(path,'https://appliance.example').searchParams)
    return fixture(path,query)
  }
  const report = await collectSlaReport(read,30,asOf)
  assert.equal(report.schedules[0].periods.length,3)
  assert.equal(queries[0].get('dateFrom'),'2026-11-19')
  assert.equal(queries[0].get('dateTo'),'2026-12-18')
  await readSlaInstances(read,report.schedules[0],missed.from,missed.to)
  const period = queries.at(-1)
  assert.equal(period.get('ScheduleType'),'Backup')
  assert.equal(period.get('dateFrom'),missed.from)
  assert.equal(period.get('dateTo'),missed.to)
  assert.deepEqual(period.getAll('SlaComplianceStatusFilter'),['MetSla','MissedSla','Removed'])
})

test('SLA marks missing evidence, preserves zero percentages and propagates revoked credentials', async () => {
  const data = await collectSlaReport(async (path,query) => {
    if (path.includes('/slaTimeSeries/')) {
      if (query.ScheduleType==='Snapshot') throw new Error('private appliance payload')
      return [{...missed,achievedSlaPercent:0}]
    }
    if (path.includes('/slaInstances/')) return {items:[]}
    return fixture(path,query)
  },7,asOf)
  const [backup,snapshot] = data.schedules
  assert.equal(backup.periods[0].percent,0)
  assert.ok(slaFindings(snapshot).includes('No period data'))
  assert.ok(!slaFindings(snapshot).includes('Missed period'))
  assert.equal(data.warnings.length,1)
  assert.doesNotMatch(JSON.stringify(data),/private appliance payload/)
  await assert.rejects(collectSlaReport(async (path,query)=>{
    if (path.includes('/slaInstances/')) throw Object.assign(new Error('revoked'),{status:401})
    return fixture(path,query)
  },7,asOf),/revoked/)
})
