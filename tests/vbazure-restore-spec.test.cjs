// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)

const { restoreActions, restoreModes, restoreDraftSchema, buildRestoreSpec, AzureRestoreError } = require('../lib/vbazure/restore-spec.ts')
const id = 'ab7420be-7c62-4879-97b1-c9642677c27d'
const point = { id, source: 'virtualMachines', status: 'retained', kind: 'Backup', corrupted: false, hasOsDisk: true }
const serviceAccountId = 'd2309134-a04c-4f15-b16c-1c815abb8282'
const draft = { operation: 'vm', mode: 'original', reason: 'Recovery exercise', serviceAccountId }
const serviceAccounts = [{ id: serviceAccountId, name: 'Recovery' }]
const osDisk = { diskId: 'os', diskName: 'vm-os' }
const dataDisks = [{ diskId: 'data', diskName: 'vm-data' }, { diskId: 'logs', diskName: 'vm-logs' }]
const snapshot = {
  name: 'vm', serviceAccountId: 'source-id', subscription: { id: 'sub', name: 'Subscription' },
  region: { id: 'ukwest', name: 'UK West' },
  resourceGroup: { id: 'group', name: 'RG', subscriptionId: 'sub', regionId: 'uksouth' },
  virtualNetwork: { id: 'net', name: 'Network', regionName: 'UK West', _links: { hidden: 'omit' } },
  subnet: { name: 'default' }, size: 'Standard_B2s', osDisk, dataDisks,
  networkSecurityGroup: { id: 'nsg', name: 'Security group', regionId: 'ukwest' },
  availabilityZone: { name: '1' },
}
const options = { serviceAccounts, snapshot }
const build = (input, resources = options, source = point) => buildRestoreSpec(source, { ...draft, ...input }, resources)

test('restore action and mode gates reject spoofed routes, corrupted points, missing OS disks and direct archive restores', () => {
  assert.deepEqual(restoreActions(point), ['vm', 'disks', 'files'])
  assert.deepEqual(restoreActions({ ...point, hasOsDisk: false }), ['disks', 'files'])
  assert.deepEqual(restoreActions({ ...point, state: 'Corrupted' }), [])
  assert.deepEqual(restoreActions({ ...point, source: 'cosmosDb/continuous' }), [])
  assert.deepEqual(restoreModes('files', { source: 'fileShares' }), ['original', 'new'])
  assert.equal(restoreDraftSchema.safeParse({ ...draft, toAlternative: { name: 'spoof' } }).success, false)
  for (const input of [{ reason: ' ' }, { mode: 'download' }, { serviceAccountId: 'unlisted' },
    { operation: 'sql' }, { operation: 'delete' }, { body: {} }, { path: '/api/v10/restorePoints' }]) {
    assert.throws(() => build(input), AzureRestoreError)
  }
  for (const patch of [{ id: '../sql' }, { source: 'virtualMachines/../../other' }, { corrupted: true }, { hasOsDisk: false }, { tier: 'Archive' }]) {
    assert.throws(() => build({}, options, { ...point, ...patch }), AzureRestoreError)
  }
})

test('original VM restore defaults to powered off and uses the authoritative source account', () => {
  const spec = build({})
  assert.equal(spec.path, '/restorePoints/virtualMachines/' + id + '/restoreVirtualMachine')
  assert.deepEqual(spec.body, { reason: draft.reason, serviceAccountId, sourceServiceAccountId: 'source-id', startVmAfterRestore: false })
  assert.equal(build({ startVmAfterRestore: true }).body.startVmAfterRestore, true)
  assert.equal(build({}, { serviceAccounts }).body.toAlternative, undefined)
})

test('alternative VM placement uses trusted snapshot defaults, distinct managed disk names and no inventory metadata', () => {
  const move = { mode: 'new', name: 'recovered' }
  const target = build(move).body.toAlternative
  assert.equal(target.vmSizeName, snapshot.size)
  assert.equal(target.virtualNetwork.id, 'net')
  assert.equal(target.virtualNetwork._links, undefined)
  assert.equal(target.networkSecurityGroup.id, 'nsg')
  assert.equal(target.subnet.name, 'default')
  assert.equal(target.diskType, 'Managed')
  assert.equal(target.osDisk.name, 'recovered-os')
  assert.deepEqual(target.dataDisks.map(row => row.name), ['recovered-data-1', 'recovered-data-2'])
  assert.deepEqual(target.dataDisks.map(row => row.diskId), ['data', 'logs'])
  assert.equal(build({ ...move, name: 'other', subnet: 'isolated' }).body.toAlternative.subnet.name, 'isolated')
  for (const patch of [{ name: 'VM' }, { name: '../unsafe' }, { regionId: 'missing' }, { networkId: 'missing' }, { vmSizeName: 'unlisted' }]) {
    assert.throws(() => build({ ...move, ...patch }), AzureRestoreError)
  }
})

test('cross-region restore revalidates placement and does not reuse source networking or availability zone', () => {
  const move = { mode: 'new', name: 'recovered', subscriptionId: 's2', regionId: 'eastus',
    resourceGroupId: 'g2', networkId: 'n2', vmSizeName: 'Standard_D2s', subnet: 'production' }
  const resources = {
    ...options, subscriptions: [{ id: 's2', name: 'Other subscription' }], regions: [{ id: 'eastus', name: 'East US' }],
    resourceGroups: [{ id: 'g2', name: 'New group', subscriptionId: 's2' }],
    networks: [{ id: 'n2', name: 'New network', regionName: 'East US' }], sizes: ['Standard_D2s'],
  }
  const target = build(move, resources).body.toAlternative
  assert.equal(target.subscription.id, 's2')
  assert.equal(target.virtualNetwork.id, 'n2')
  assert.equal(target.availabilityZone, undefined)
  assert.equal(target.networkSecurityGroup, undefined)
  assert.throws(() => build({ ...move, subnet: undefined }, resources), AzureRestoreError)
  assert.throws(() => build(move, { ...resources, networks: [{ ...resources.networks[0], regionName: 'UK West' }] }), AzureRestoreError)
  assert.throws(() => build(move, { ...resources, resourceGroups: [{ ...resources.resourceGroups[0], subscriptionId: 'sub' }] }), AzureRestoreError)
})

test('original disk restore inverts selected IDs, alternative restores only selected disks', () => {
  const selected = { operation: 'disks', diskIds: ['data'] }
  const original = build(selected)
  assert.equal(original.path, '/restorePoints/virtualMachines/' + id + '/restoreDisk')
  assert.deepEqual(original.body.toOriginal.excludedDisks, [osDisk, dataDisks[1]])
  assert.equal(original.body.toAlternative, undefined)
  const target = build({ ...selected, mode: 'new', name: 'copy' }).body
  assert.equal(target.toOriginal, undefined)
  assert.equal(target.toAlternative.length, 1)
  assert.equal(target.toAlternative[0].diskId, 'data')
  assert.equal(target.toAlternative[0].name, 'copy-disk-1')
  assert.equal(target.toAlternative[0].type, 'Managed')
  assert.throws(() => build(selected, { ...options, disks: [dataDisks[0]] }), /incomplete/)
  for (const diskIds of [[], ['invalid'], ['os', 'os']]) assert.throws(() => build({ ...selected, diskIds }), AzureRestoreError)
})

test('file-level recovery distinguishes downloads, original VM files and alternate Azure file shares', () => {
  const download = build({ operation: 'files', mode: 'download', serviceAccountId: undefined }, { serviceAccounts: [] })
  assert.equal(download.path, '/restorePoints/virtualMachines/' + id + '/restoreFile')
  assert.deepEqual(download.body, { reason: draft.reason, flrRto: false })
  assert.equal(build({ operation: 'files' }).body.flrRto, true)
  const share = { ...point, source: 'fileShares' }
  const resources = { serviceAccounts, sourceId: 'original', targets: [{ id: 'next', name: 'File share' }] }
  assert.equal(build({ operation: 'files' }, resources, share).body.targetFileShareId, 'original')
  assert.equal(build({ operation: 'files', mode: 'new', targetId: 'next' }, resources, share).body.targetFileShareId, 'next')
  assert.throws(() => build({ operation: 'files', mode: 'download' }, resources, share), AzureRestoreError)
})

test('database and VNet restore bodies follow per-operation v10 property names and discovery IDs', () => {
  const resources = { serviceAccounts, targets: [{ id: 'server', name: 'Target', azureId: '/subscriptions/sub/db' }],
    accounts: [{ id: 'db-login', name: 'Saved account' }], databases: ['orders'], sourceRegion: 'ukwest',
    subscriptions: [snapshot.subscription], regions: [snapshot.region] }
  const target = { mode: 'new', name: 'orders_new', accountId: 'db-login', targetId: 'server' }
  const sql = build({ ...target, operation: 'sql' }, resources, { ...point, source: 'sql' })
  assert.equal(sql.path, '/restorePoints/sql/' + id + '/restoreDb')
  assert.deepEqual(sql.body.newLocation, { targetServerId: 'server', newName: 'orders_new' })
  assert.equal(sql.body.sqlAccountId, 'db-login')
  const pg = build({ ...target, operation: 'postgres', enableEntraIdAuthentication: true }, resources, { ...point, source: 'postgresFlexible' })
  assert.equal(pg.body.accountId, undefined)
  assert.deepEqual(pg.body.databasesRestoreOptions, [{ databaseSourceName: 'orders', databaseTargetName: 'orders_new' }])
  const cosmos = build({ ...target, operation: 'cosmos' }, resources, { ...point, source: 'cosmosDb/repository' })
  assert.deepEqual(cosmos.body, { ServiceAccountId: serviceAccountId, TargetCosmosDbAccountId: '/subscriptions/sub/db',
    Reason: draft.reason, DatabaseAccountId: 'db-login' })
  const vnet = build({ operation: 'vnet', mode: 'new', name: '-test', subscriptionId: 'sub', regionId: 'ukwest' },
    resources, { ...point, source: 'vnets' })
  assert.equal(vnet.body.restoreType, 'ToDifferent')
  assert.deepEqual(vnet.body.toAlternative, { suffix: '-test', subscriptionId: 'sub', regionId: 'ukwest' })
})

test('archive retrieval is explicit, time-limited and isolated from ordinary restore bodies', () => {
  const archive = { ...point, kind: 'Archive', tier: 'Archive', retrieval: 'None' }
  const input = { operation: 'retrieve', priority: 'Normal', daysToKeep: 2, serviceAccountId: undefined }
  const retrieval = build(input, { serviceAccounts: [] }, archive)
  assert.equal(retrieval.path, '/restorePoints/virtualMachines/' + id + '/retrieveData')
  assert.deepEqual(retrieval.body, { dataRetrievalPriority: 'Normal', daysToKeep: 2 })
  for (const daysToKeep of [0, 31, 1.25]) assert.throws(() => build({ ...input, daysToKeep }, options, archive), AzureRestoreError)
  assert.deepEqual(restoreActions({ ...archive, retrieval: 'Retrieving' }), [])
  const restored = { ...archive, retrieval: 'Retrieved', retrievedUntil: '2026-01-05T00:00:00Z' }
  assert.deepEqual(restoreActions(restored, Date.parse('2026-01-04')), ['vm', 'disks', 'files'])
  assert.deepEqual(restoreActions(restored, Date.parse('2026-01-05')), ['retrieve'])
})
