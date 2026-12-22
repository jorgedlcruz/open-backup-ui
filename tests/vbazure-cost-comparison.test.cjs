// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)
const { atlasComparison } = require('../lib/vbazure/cost-comparison.ts')
const { backupSpend } = require('../lib/vbazure/backup-spend.ts')
const { discoverBackupResources } = require('../lib/vbazure/backup-resources.ts')
const { queryAzureSpend } = require('../lib/vbazure/cost-variance.ts')

const policy = 'deafbeef-1234-4567-8123-0123456789ab'
const other = 'abcdef00-1111-4444-aaaa-000000000000'
const scope = { subscriptionId:'aaaaaaaa-0000-4000-8000-000000000001', name:'Dev', groups:[] }
const root = '/subscriptions/' + scope.subscriptionId + '/resourceGroups/shared/providers/'
const snap = 'Veeam.Snapshot.' + policy
const resourceId = root + 'Microsoft.Compute/snapshots/' + snap
const point = 'db22b5ab-e1d4-4e7e-9c73-60abf85adbbe'
const session = '01d6be42-b107-4759-aa9d-0742aef071f3'
const region = 'West US 3'
const date = '2024-02-10'
const asOf = '2024-02-14T02:00:00Z'
const filters = { policies:[], regions:[], search:'', currency:'USD' }
const row = (policyId = policy, site = region, total = 29) => ({
  currency:'USD', policyName:policyId === policy ? 'Monthly Classic' : 'Hourly SLA', policyId, region:site, total,
})
const sample = (rows, when = date) => ({ date:when, complete:true, unpricedPolicies:0, rows })
const item = (amount, policyId, site = region) => ({ amount, policyId, region:site, inferred:false })
const compare = (rows, charges, selection = {}) => atlasComparison({ asOf, snapshots:[sample(rows)] },
  { currency:'USD', days:[{ date, charges }] }, { ...filters, ...selection })

test('One day of charges is compared to one calendar day of forecast, including credits and a real zero', () => {
  const charges = [item(2, policy), item(1, policy), item(-0.5, policy), item(0, other, 'UK West')]
  const rows = [row(), row(other, 'UK West', 58)]
  const report = compare(rows, charges)
  assert.deepEqual(report.total, { forecast:3, actual:2.5 })
  assert.equal(report.approximate, false)
  assert.deepEqual(report.daily.get(date).policies.get(policy), {forecast:1, actual:2.5})
  assert.deepEqual(compare(rows, charges, {search:'hourLY'}).total, {forecast:2, actual:0})
  assert.deepEqual(compare(rows, charges, {regions:[region]}).total, {forecast:1, actual:2.5})
  assert.equal(compare(rows, charges, {policies:[other],regions:[region]}), undefined)
})

test('Regional charges stay pooled across policies. A filtered policy never inherits an ambiguous charge', () => {
  const rows = [row(), row(other), row(other, 'UK West')]
  const charges = [item(1, policy), item(10), item(2, other, 'UK West'), {amount:30}]
  const report = compare(rows, charges)
  assert.deepEqual(report.total, {forecast:3, actual:13})
  assert.deepEqual(report.daily.get(date).shared, {forecast:1, actual:10})
  assert.equal(report.excluded, 30)
  assert.equal(compare(rows, charges, {search:'classic'}).total.actual, 1)
  assert.equal(compare(rows, charges, {regions:[region]}).total.actual, 11)
  assert.equal(compare(rows, charges, {policies:[other]}).total.actual, 2)
  assert.equal(compare(rows, charges, {policies:[other], regions:[region]}), undefined)
  assert.equal(compare([row()], [item(4, other)]), undefined)
  assert.equal(compare([row()], [item(4)]).approximate, true)
  assert.equal(compare([row()], [item(4,policy)],{currency:'EUR'}), undefined)
})

test('Incomplete or missing days stay gaps, even when an API read supplies today or a longer range', () => {
  const dates = [date, '2024-02-11', '2024-02-12', '2024-02-13', '2024-02-14']
  const snapshots = dates.map(d=>sample([row()],d))
  snapshots[1].complete = false
  const days = dates.map(d=>({date:d,charges:[item(3,policy)]}))
  days.splice(2,1)
  const report = atlasComparison({asOf,snapshots},{days,currency:'USD'},filters)
  assert.equal(report.days,2)
  assert.equal(report.start,date)
  assert.equal(report.end,'2024-02-13')
  assert.deepEqual(report.total,{forecast:2,actual:6})
  assert.deepEqual([...report.daily.keys()],[date,'2024-02-13'])
  assert.equal(atlasComparison({asOf,snapshots:[]},{days,currency:'USD'},filters), undefined)
})

test('Snapshot ownership joins fixed appliance paths, and only aggregate amounts and forecast dimensions leave the server', async () => {
  const input = {
    '/system/serverInfo':{},
    '/restorePoints/virtualMachines/diskSnapshots':[{
      subscription:{id:scope.subscriptionId},resourceGroup:{name:'shared'},name:snap,region:{name:'UK South'},
      _links:{restorepoint:{href:'https://invalid.example/api/v10/restorePoints/virtualMachines/'+point}},
    }],
    '/restorePoints/virtualMachines':[{id:point,jobSessionId:session,backupDestination:'Snapshot',regionName:region}],
    '/jobSessions':[{id:session, type:'PolicySnapshot', backupJobInfo:{policyId:policy}}],
  }
  const calls = []
  const inventory=await discoverBackupResources(async (path,args) => {
    calls.push(path)
    if (path.endsWith('/jobSessions')) assert.equal(args.Types,'PolicySnapshot')
    const data = input[path.slice('/api/v10'.length)] || []
    return Array.isArray(data)? {offset:0,results:data}:data
  },[scope.subscriptionId])
  assert.ok(calls.every(path=>path.startsWith('/api/v10/')))
  assert.equal(inventory.resources[0].policyId, policy)
  const spend = await queryAzureSpend(scope.subscriptionId,[],async (_,body)=>{
    assert.equal(body.dataset.grouping[1].name,'ResourceLocation')
    return {properties:{
      columns:['UsageDate','ResourceId','CostUSD','ResourceLocation','Currency','PreTaxCost'].map(name=>({name})),
      rows:[[20240210,resourceId,4,'uk south','GBP',3],
        [20240210,resourceId.replace(policy,other),2,'us west 3','GBP',1.5]],
    }}
  },new Date(asOf))
  const snapshots = [sample([row(),row(other)])]
  const result = backupSpend([spend],[scope],inventory,snapshots,false)
  assert.equal(result.matched.days[0].charges[0].region, region)
  assert.doesNotMatch(JSON.stringify(result), /invalid.example|Veeam\.Snapshot|\/subscriptions\/|db22b5ab|01d6be42/)
  const exact = atlasComparison({asOf,snapshots},result.matched,filters)
  assert.deepEqual(exact.total,{forecast:1,actual:4})
  const broad = atlasComparison({asOf,snapshots},result.withNames,filters)
  assert.equal(broad.approximate,true)
  assert.deepEqual(broad.total,{forecast:2,actual:6})
  assert.equal(broad.daily.get(date).shared.actual,2)
  assert.equal(atlasComparison({asOf,snapshots},result.withNames,{...filters,policies:[policy]}).total.actual,4)
  assert.equal(backupSpend([spend],[scope],{...inventory,partial:true},snapshots,false).matched.days,undefined)
})
