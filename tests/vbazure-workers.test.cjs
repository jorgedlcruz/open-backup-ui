// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)
const { collectWorkers, workerMilliseconds, workerDuration } = require('../lib/vbazure/workers.ts')

function appliance(overrides = {}) {
  const region = { id: 'uksouth', name: 'UK South' }
  const reports = {
    workers: [
      { resourceId: 'vm1', regionId: 'UKSouth', region: region.name, name: 'agent', status: 'Idle', host: 'agent1' },
      { resourceId: 'vm2', regionId: region.id, region: region.name, name: 'agent', status: 'Deallocated', host: 'agent2' },
    ],
    'workers/statistics': { countOfWorkers: 0, runningWorkers: 0, usedWorkers: 5, deployedWorkers: 3, totalCycleTime: '01:24:05' },
    'workers/profiles': [
      { region, minInstances: 0, maxInstances: 5, virtualMachineSimpleType: 'Standard_B2s', virtualMachineArchiveType: 'Standard_D2s_v3' },
      { region: {id:'ukwest', name:'UK West'}, minInstances: 1, maxInstances: 3, virtualMachineMediumType: 'Standard_D4s_v3' },
    ],
    'workers/networkConfiguration': [
      { region, subscriptionName: 'East', configurationType:'Automatic', forbidPublicIp:false,
        virtualNetwork: {name:'vnet1',subnet:'subnet1',resourceId:'private-value'}, networkSecurityGroup:{name:'sg1'} },
      { region, subscriptionName: 'West', configurationType:'Manual', forbidPublicIp:true, tenantId:'private-value' },
    ],
    'overview/bottlenecksOverview': {
      workerWaitTimeState:'Optimized', averageWorkersWaitTimeMin:'00:00:00.0009511', maximumWorkersWaitTimeMin:'00:00:32.154',
      workerBottleneckRegion:'UK West', cpuQuotaState:'Exceeded', cpuQuotaBottleneckRegion:'UK South',
      storageAccountBottleneckState:'Throttled', storageAccountBottleneckRegion:'West US', storageAccountBottleneckName:'StorageA',
      storageAccountBottleneckResourceId:'private-value',
    },
    ...overrides,
  }
  const calls = []
  return {calls, read:async (path, query) => {
    const key = path.slice('/api/v10/'.length)
    calls.push([path,query?.Offset])
    assert.ok(path.startsWith('/api/v10/'))
    const data = reports[key]
    assert.ok(data)
    if (data instanceof Error) throw data
    if (!Array.isArray(data)) return data
    return { offset:query.Offset, totalCount:data.length, limit:1, results:data.slice(query.Offset, query.Offset+1) }
  }}
}

test('worker regions join by ID across capped pages, including empty profiles and multiple subscription networks', async () => {
  const {read,calls} = appliance()
  const report = await collectWorkers(read)
  assert.deepEqual(report.warnings, [])
  assert.equal(report.workers.length, 2)
  assert.equal(report.statistics.current, 0)
  assert.equal(report.statistics.running, 0)
  assert.equal(report.statistics.used, 5)
  assert.equal(report.statistics.deployed, 3)
  assert.equal(report.statistics.cycleMs, 5045000)
  assert.deepEqual(report.regions.map(region=>[region.name,region.workers]), [['UK South',['vm1','vm2']], ['UK West',[]]])
  const [south,west] = report.regions
  assert.equal(south.profile.min, 0)
  assert.equal(south.profile.max, 5)
  assert.deepEqual(south.profile.sizes.map(item=>item.tier), ['All-purpose','Archive'])
  assert.deepEqual(west.profile.sizes, [{tier:'Medium',size:'Standard_D4s_v3'}])
  assert.deepEqual(south.networks.map(n=>[n.mode,n.subscription,n.privateOnly]), [['Automatic','East',false],['Manual','West',true]])
  assert.deepEqual(report.wait, {state:'Optimized',region:'UK West',averageMs:0.9511,peakMs:32154})
  assert.deepEqual(report.quota, {state:'Exceeded',region:'UK South'})
  assert.deepEqual(report.storage, {state:'Throttled',region:'West US',account:'StorageA'})
  assert.doesNotMatch(JSON.stringify(report), /private-value/)
  assert.equal(calls.filter(([,offset])=>offset===1).length, 3)
})

test('idle workers preserve live region profiles and distinguish unavailable feeds from zero', async () => {
  const {read} = appliance({workers:[], 'workers/statistics':new Error('private-value'), 'workers/networkConfiguration':new Error('private-value')})
  const report = await collectWorkers(read)
  assert.equal(report.complete.workers, true)
  assert.equal(report.complete.networks, false)
  assert.equal(report.statistics.running, undefined)
  assert.equal(report.regions.length, 2)
  assert.ok(report.regions.every(region=>region.workers.length === 0))
  assert.equal(report.warnings.length, 2)
  assert.doesNotMatch(JSON.stringify(report), /private-value/)
})

test('worker collection rejects changed sources and expired sessions even on optional reads', async () => {
  for (const [path,status] of [['workers',401],['overview/bottlenecksOverview',409]]) {
    const {read} = appliance({ [path]:Object.assign(new Error(),{status}) })
    await assert.rejects(collectWorkers(read), {status})
  }
  await assert.rejects(collectWorkers(async()=>{ throw new Error('private-value') }), /No worker data/)
})

test('worker wait and cycle times handle tick precision, missing evidence and days', () => {
  assert.equal(workerDuration(workerMilliseconds('00:00:00')), '0 s')
  assert.equal(workerDuration(workerMilliseconds('00:00:00.0000001')), '<0.01 ms')
  assert.equal(workerDuration(workerMilliseconds('00:00:00.0009511')), '0.95 ms')
  assert.equal(workerDuration(workerMilliseconds('00:01:07.1')), '1 min 7 s')
  assert.equal(workerDuration(workerMilliseconds('1.03:14:05')), '27 h 14 min')
  for (const value of [null, undefined, 99, '00:67:00', 'bad']) assert.equal(workerDuration(workerMilliseconds(value)), '—')
})
