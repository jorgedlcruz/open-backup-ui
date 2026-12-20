// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)

const { getRestoreOptions } = require('../lib/vbazure/restore-options.ts')
const { buildRestoreSpec, AzureRestoreError } = require('../lib/vbazure/restore-spec.ts')
const point = { id: 'eadf15bc-52a2-432e-ba5b-954939bc1001', source: 'virtualMachines',
  status: 'retained', kind: 'Backup', hasOsDisk: true, corrupted: false }
const object = { resourceId: 'vm', name: 'original' }
const disk = { diskId: 'os', diskName: 'original-os' }
const serviceAccountId = '4d5b095b-c484-424d-883e-d16cfce8905f'
const draft = { operation: 'vm', mode: 'new', name: 'copy', reason: 'test', serviceAccountId }
const subscription = { id: 'sub', name: 'Subscription' }
const region = { id: 'westus3', name: 'West US 3' }
const group = { id: 'group', name: 'Group', subscriptionId: 'sub' }
const network = { id: '/subscriptions/sub/net', name: 'Network', regionName: 'westus3' }
const snapshot = {
  vmId: object.resourceId, name: object.name, serviceAccountId, subscription, region, size: 'Standard_B2s',
  osDisk: disk, dataDisks: [], resourceGroup: group, subnet: { name: 'default' }, virtualNetwork: network,
}
const page = results => ({ results, offset: 0, limit: 500 })
const service = { accountId: serviceAccountId, name: 'Default', accountState: 'Created', cloudState: 'Valid',
  purposes: ['VirtualMachineRestore'], applicationId: 'private', description: 'hidden', tenantId: 'tenant' }

test('VM discovery is point-scoped, role-filtered and produces a valid minimal alternate request without writes', async () => {
  const paths = []
  const read = async (path, query) => {
    paths.push(path)
    if (path === '/api/v10/accounts/azure/service') {
      assert.equal(query.Purpose, 'VirtualMachineRestore')
      return page([service, { ...service, purposes: ['VirtualMachineBackup'] }, { ...service, cloudState: 'Invalid' }])
    }
    if (path.startsWith('/api/v10/restorePoints/virtualMachines/')) {
      assert.equal(query.RestorePointId, point.id)
      assert.equal(query.VirtualMachineId, 'vm')
      return path.endsWith('/diskSnapshots') ? page([{ ...disk, sku: 'private' }]) :
        page([{ ...snapshot, _links: { resource: 'hidden' } }])
    }
    if (path.endsWith('/subscriptions')) {
      assert.equal(query.AccountId, serviceAccountId)
      return page([{...subscription,tenantId:'target-tenant',environment:'Global',password:'private'}, { id: 'disabled', name: 'Disabled', status: 'Disabled' }])
    }
    if (path.includes('/virtualNetworks/')) {
      assert.equal(Buffer.from(decodeURIComponent(path.split('/').pop()),'base64').toString(),network.id)
      assert.deepEqual(query,{accountId:serviceAccountId,Expand:'Subnets'})
      return {...network,_embeddedResources:{subnets:[{name:'default',addressSpace:'10.1.2.0/24',_links:'private'}]}}
    }
    assert.equal(query.SubscriptionId, 'sub')
    assert.equal(query.ServiceAccountId, serviceAccountId)
    if (path.endsWith('/regions')) return page([region])
    if (path.endsWith('/resourceGroups')) return page([group])
    if (path.endsWith('/virtualMachineSizes')) {
      assert.equal(query.Region, 'westus3')
      assert.equal(query.RegionId, undefined)
      return [{ name: snapshot.size }, { name: snapshot.size }, { name: 'other', subscriptionId: 'not-selected' }]
    }
    assert.equal(query.RegionId, 'westus3')
    if (path.endsWith('/virtualNetworks')) return page([{ ...network, id: network.id.toUpperCase() }])
    if (path.endsWith('/networkSecurityGroups')) return page([])
    throw Error('Unexpected path')
  }
  const initial = await getRestoreOptions(read, object, point, {})
  assert.equal(paths.length, 3)
  assert.deepEqual(initial.serviceAccounts, [{ id: serviceAccountId, name: 'Default' }])
  assert.deepEqual(initial.disks, [disk])
  assert.doesNotMatch(JSON.stringify(initial), /private|hidden|tenant|applicationId|_links/)
  const placements = await getRestoreOptions(read, object, point, draft)
  assert.deepEqual(placements.subscriptions, [{...subscription,tenantId:'target-tenant',environment:'Global'}])
  assert.deepEqual(placements.sizes, [snapshot.size])
  assert.equal(placements.networks[0].id, network.id)
  const spec = buildRestoreSpec(point, draft, placements)
  assert.equal(spec.body.toAlternative.osDisk.diskId, 'os')
  assert.equal(spec.body.toAlternative.virtualNetwork.id, network.id)
  assert.equal(spec.body.toAlternative.subscription.tenantId,'target-tenant')
  assert.equal(spec.body.toAlternative.osDisk.resourceGroup.tenantId,'target-tenant')
  assert.deepEqual(spec.body.toAlternative.subnet,{name:'default',addressSpace:'10.1.2.0/24'})
  assert.doesNotMatch(JSON.stringify(spec),/private|_links/)
  assert.throws(()=>buildRestoreSpec(point,{...draft,subnet:'foreign'},placements),/subnet/)
  assert.throws(()=>buildRestoreSpec(point,draft,{...placements,resourceGroups:[{...group,tenantId:'different'}]}),/tenant/)
  assert.throws(() => buildRestoreSpec(point, draft, { ...placements, networks: [] }), AzureRestoreError)
})

test('wrong account, foreign snapshot, partial disks and archive retrieval fail closed or avoid unrelated reads', async () => {
  const read = async path => {
    if (path.endsWith('/service')) return page([service])
    if (path.endsWith('/snapshots')) return page([snapshot])
    if (path.endsWith('/diskSnapshots')) return page([disk])
    throw Error('Unexpected resource')
  }
  await assert.rejects(getRestoreOptions(read, object, point, { ...draft, serviceAccountId: 'stale' }), AzureRestoreError)
  await assert.rejects(getRestoreOptions(read, { ...object, resourceId: 'another' }, point, draft), /does not match/)
  await assert.rejects(getRestoreOptions(path => path.endsWith('/diskSnapshots') ? page([{diskId: 'partial'}]) : read(path),
    object, point, draft), /disk lists/)
  let reads = 0
  const archive = await getRestoreOptions(async () => { reads++ }, object, { ...point, tier: 'Archive' }, { operation: 'retrieve' })
  assert.equal(reads, 0)
  assert.deepEqual(archive.serviceAccounts, [])
})

test('SQL, PostgreSQL, VNet, file share and Cosmos queries resolve only matching roles and scoped resources', async () => {
  for (const [source, operation, role, endpoint] of [
    ['sql', 'sql', 'AzureSqlRestore', 'sqlServers'], ['postgresFlexible', 'postgres', 'PostgresFlexibleServerRestore', 'postgresFlexibleServers'],
    ['fileShares', 'files', 'AzureFiles', 'fileShares'], ['cosmosDb/repository', 'cosmos', 'CosmosRestore', 'cosmosDb'],
    ['vnets', 'vnet', 'VnetRestore', 'regions'],
  ]) {
    const read = async (path, query) => {
      if (path.endsWith('/service')) {
        assert.equal(query.Purpose, role)
        return page([{ ...service, purposes: [role] }])
      }
      if (path.endsWith('/standard/names')) {
        assert.equal(query.Type, 'Database')
        return page([{ id: 'account', name: 'Saved', username: 'hidden' }])
      }
      if (path.startsWith('/api/v10/restorePoints/')) {
        assert.equal(path, '/api/v10/restorePoints/' + source + '/' + point.id)
        return { id: point.id, databaseId: 'vm', sqlServerId: 'sql', regionId: region.id, subscriptionId: 'sub',
          serverId: 'vm', databases: [{ databaseSourceName: 'sales' }] }
      }
      if (path.endsWith('/subscriptions')) return page([subscription])
      assert.ok(path.endsWith('/' + endpoint))
      assert.equal(query.ServiceAccountId, serviceAccountId)
      return page([{ id: 'destination', name: 'Target', azureId: 'azure', _links: 'hidden' }])
    }
    const result = await getRestoreOptions(read, object, { ...point, source }, { operation, mode: 'new', serviceAccountId })
    assert.equal(result.serviceAccounts.length, 1)
    if (source === 'vnets') assert.equal(result.sourceRegion, region.id)
    else assert.equal(result.targets[0].id, 'destination')
    if (operation === 'postgres') assert.deepEqual(result.databases, ['sales'])
    if (operation === 'cosmos') assert.equal(result.targets[0].azureId, 'azure')
    if (operation === 'sql') assert.deepEqual(result.accounts, [{ id: 'account', name: 'Saved' }])
    assert.doesNotMatch(JSON.stringify(result), /hidden/)
  }
})
