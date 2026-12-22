// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)
const { discoverBackupResources } = require('../lib/vbazure/backup-resources.ts')

const selected = 'aaaaaaaa-1234-4567-8123-123456789abc'
const other = 'bbbbbbbb-1234-4567-8123-123456789abc'
const root = (group, sub = selected) => '/subscriptions/' + sub + '/resourceGroups/' + group
const vm = group => root(group) + '/providers/Microsoft.Compute/virtualMachines/VM-01'
const storage = 'cloudInfrastructure/storageAccounts'
const disks = 'restorePoints/virtualMachines/diskSnapshots'
const networks = 'workers/networkConfiguration'
const subscriptions = 'cloudInfrastructure/subscriptions'
const policies = 'policy/slaBased/virtualMachines'
const resource = (kind, group, resourceId) => ({ subscriptionId:selected, kind, group, ...(resourceId && { resourceId }) })

function appliance(data = {}, size = 2) {
  const calls = []
  async function read(path, query) {
    const name = path.slice('/api/v10/'.length)
    calls.push({ name, query })
    const result = data[name] || (name === 'system/serverInfo' ? {} : [])
    if (result instanceof Error) throw result
    if (!Array.isArray(result)) return result
    const offset = name === storage ? query.offset : query.Offset
    return { offset, limit:size, results:result.slice(offset, offset + size) }
  }
  return { calls, discover:(ids = [selected]) => discoverBackupResources(read, ids) }
}

test('Group hints and active workers are scoped and deduplicated without attributing network or protected VM groups', async () => {
  const { discover, calls } = appliance({
    'system/serverInfo':{ subscriptionId:selected, resourceGroup:'Appliance', azureVmId:vm('Appliance') },
    [subscriptions]:[
      { id:selected, workerResourceGroupName:'Ephemeral' },
      { id:other, workerResourceGroupName:'Foreign' },
    ],
    [networks]:[
      { subscriptionId:selected, resourceGroup:'EPHEMERAL' },
      { subscriptionId:selected, resourceGroup:'Idle', virtualNetwork:{ resourceGroupName:'Shared' } },
      { subscriptionId:selected, virtualNetwork:{ resourceGroupName:'Shared' } },
    ],
    workers:[{ resourceId:vm('Ephemeral') }, { resourceId:vm('Ephemeral').toUpperCase() },
      { resourceId:vm('Ephemeral').replace(selected, other) }],
    virtualMachines:[{ azureId:vm('Protected') }],
  })
  const { resources, partial } = await discover([selected.toUpperCase(), selected])
  assert.equal(partial, false)
  assert.equal(resources.length, 3)
  assert.deepEqual(resources.find(r => r.kind === 'appliance'), resource('appliance', 'Appliance', vm('Appliance')))
  assert.deepEqual(resources.find(r => r.resourceId && r.kind === 'worker').resourceId.toLowerCase(), vm('Ephemeral').toLowerCase())
  assert.deepEqual(resources.find(r => !r.resourceId), resource('worker', 'Idle'))
  assert.ok(!calls.some(c => ['virtualMachines', storage, 'cloudInfrastructure/resourceGroups'].includes(c.name)))
})

test('Repositories join only by Veeam storage ID, with lowercase paging and no duplicate account per container', async () => {
  const account = root('Backups') + '/providers/Microsoft.Storage/storageAccounts/store'
  const { discover, calls } = appliance({
    repositories:[{ azureStorageAccountId:'Acct' }, { azureStorageAccountId:'acct' }, { azureStorageAccountId:'remote' }],
    [storage]:[
      { id:'unrelated', name:'Acct', resourceId:account.replace('Backups', 'Shared') },
      { id:'remote', resourceId:account.replace(selected, other) },
      { id:'Acct', resourceId:account, subscriptionId:selected, resourceGroupName:'Backups' },
    ],
  })
  assert.deepEqual(await discover(), { partial:false, resources:[resource('repository', 'Backups', account)] })
  assert.deepEqual(calls.filter(c => c.name === storage).map(c => c.query.offset), [0,2])
})

test('Paged disk snapshot names identify only snapshots and supersede their SLA target group hints', async () => {
  const group = { name:'Snaps', resourceId:root('Snaps'), subscriptionId:selected }
  const row = { resourceGroup:group, subscription:{ id:selected }, diskId:vm('Production'), diskName:'ProductionDisk' }
  const { discover, calls } = appliance({
    [policies]:[{ snapshotDestinations:[
      { subscriptionId:selected, resourceGroupId:root('SNAPS') },
      { subscriptionId:selected, resourceGroupId:'group-key' },
      { subscriptionId:other, resourceGroupId:root('Outside', other) },
    ] }],
    'cloudInfrastructure/resourceGroups':[
      { id:'group-key', subscriptionId:other, name:'Outside' },
      { id:'group-key', subscriptionId:selected, name:'Future' },
    ],
    [disks]:[{ ...row, name:'Snapshot01' }, { ...row, name:'Snapshot01' }, { ...row, name:'Snapshot02' }],
  })
  const snapshot = n => resource('snapshot', 'Snaps', root('Snaps') + '/providers/Microsoft.Compute/snapshots/Snapshot0' + n)
  assert.deepEqual(await discover(), { partial:false, resources:[resource('snapshot', 'Future'), snapshot(1), snapshot(2)] })
  assert.deepEqual(calls.filter(c => c.name === disks).map(c => c.query.Offset), [0,2])
})

test('Missing catalog evidence, inconsistent scope, source identifiers and wrong ARM providers never widen billing', async () => {
  const { discover } = appliance({
    repositories:[{ azureStorageAccountId:'unknown' }, { azureStorageAccountId:'not-storage' }],
    [storage]:[{ id:'not-storage', resourceId:vm('Production') }],
    [disks]:[
      { resourceGroup:{ name:'Production', subscriptionId:selected }, diskId:vm('Production') },
      { resourceGroup:{ name:'Snaps', subscriptionId:other }, subscription:{ id:selected }, name:'Conflicting' },
    ],
    workers:[{ resourceId:root('Shared') + '/providers/Microsoft.Network/virtualNetworks/vnet' }],
    [networks]:[{ subscriptionId:selected, resourceGroup:'../unsafe' }],
    'system/serverInfo':{ subscriptionId:selected, resourceGroup:'Local', azureVmId:vm('Local').replace(selected, other) },
  })
  assert.deepEqual(await discover(), { partial:true, resources:[] })
})

test('An unavailable optional feed preserves other evidence and auth or source failures abort discovery', async () => {
  const { discover } = appliance({
    [disks]:new Error('unsupported'), 'system/serverInfo':new Error('unavailable'),
    [subscriptions]:[{ id:selected, workerResourceGroupName:'Worker-Group' }],
  })
  assert.deepEqual(await discover(), { partial:true, resources:[resource('worker', 'Worker-Group')] })
  for (const status of [401,409]) {
    const failure = Object.assign(new Error('source invalidated'), { status })
    await assert.rejects(appliance({ workers:failure }).discover(), failure)
  }
})

test('No selected subscription performs no reads and large snapshot listings are bounded and marked partial', async () => {
  const snapshot = { name:'Recovery', subscription:{ id:selected }, resourceGroup:{ name:'Data' } }
  const { calls, discover } = appliance({ [disks]:Array(5100).fill(snapshot) }, 500)
  assert.deepEqual(await discover([]), { resources:[], partial:false })
  assert.deepEqual(await discover(['invalid']), { resources:[], partial:true })
  assert.equal(calls.length, 0)
  const result = await discover()
  assert.equal(result.partial, true)
  assert.equal(result.resources.length, 1)
  assert.equal(calls.filter(c => c.name === disks).length, 10)
})
