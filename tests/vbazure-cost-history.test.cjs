// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file)

const { AzureCostHistoryStore } = require('../lib/server/azure-cost-history.ts')
const { summarizePrediction } = require('../lib/vbazure/cost-history.ts')
const { collectAzureCostInputs } = require('../lib/vbazure/collect.ts')
const scope = 'a'.repeat(64)
const initial = '2026-12-31T23:51:02.000Z'
const row = (region, total, backupCost = total) => ({
  name: 'private-vm-name', id: 'private-resource-id', total, region, costs: { backupCost },
})
const policy = (id, currency, ...rows) => ({id, name:'policy-' + id, currency, enabled: true, rows, assumptions:[], warnings:[]})
const quote = (amount = 12) => ({estimates:[policy('one', 'USD', row('UK West', amount))]})
function fixture(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'azure-cost-test-'))
  t.after(() => fs.rmSync(folder, {recursive:true, force:true}))
  let time = Date.parse(initial)
  const store = () => new AzureCostHistoryStore(folder, () => time)
  return {store, folder, advance: ms => { time += ms }}
}

test('daily observations group by real workload region, policy ID and currency and retain breakdowns only', () => {
  const data = {estimates:[
    policy('one','USD',row('UK West',2), row('UK West',3,null), row('West US 3',0)),
    policy('two','USD',row('UK West',6)),
    policy('three','EUR',row('UK West',7)),
    {...policy('off','EUR',row('UK West',100)),enabled:false},
  ]}
  const result = summarizePrediction(data, initial)
  assert.equal(result.complete, true)
  assert.deepEqual(result.rows.map(r=>[r.region,r.policyId,r.currency,r.objectCount,r.total]), [
    ['UK West','one','USD',2,5],['West US 3','one','USD',1,0],['UK West','two','USD',1,6],['UK West','three','EUR',1,7],
  ])
  assert.equal(result.rows[0].costs.backupCost, null)
  assert.doesNotMatch(JSON.stringify(result), /private-vm-name|private-resource-id/)
})

test('one complete quote is durable per UTC day across restarts, simultaneous writers, refreshes and gaps', async t => {
  const {store, advance} = fixture(t)
  const first = store(), second = store()
  let calls = 0
  const request = async()=> {calls++; return quote()}
  await Promise.all([first.capture(scope,request), first.capture(scope,request), second.capture(scope,request)])
  assert.equal(await store().capture(scope,request,true),'ready')
  assert.equal(calls,1)
  advance(11*60000)
  await first.capture(scope,async()=>quote(15))
  advance(2*86400000)
  await first.capture(scope,async()=>quote(18))
  const {snapshots} = await store().list(scope,7)
  assert.deepEqual(snapshots.map(s=>[s.date,s.rows[0].total]),[['2026-12-31',12],['2027-01-01',15],['2027-01-03',18]])
  assert.equal((await second.list(scope,2)).snapshots.length,1)
  assert.deepEqual((await first.list('b'.repeat(64),30)).snapshots,[])
  await assert.rejects(first.list('../outside',7), /Invalid Azure history/)
})

test('unpriced items never become free or erase prior quotes, incomplete samples can be repaired', async t => {
  const {store,advance} = fixture(t)
  const s=store()
  advance(60*60000)
  const partial = async()=>({estimates:[policy('one','USD',row('UK West',8),row('West US 3',null))]})
  assert.equal(await s.capture(scope,partial),'partial')
  const saved = (await s.list(scope,30)).snapshots[0]
  assert.equal(saved.unpricedPolicies,1)
  assert.equal(saved.complete,false)
  assert.equal(await s.capture(scope,async()=>quote(11)),'partial')
  assert.equal(await s.capture(scope,async()=>quote(null),true),'failed')
  assert.deepEqual((await s.list(scope,30)).snapshots,[saved])
  advance(61*60000)
  assert.equal(await s.capture(scope,async()=>quote(11)),'ready')
  assert.equal((await s.list(scope,30)).snapshots[0].rows[0].total,11)
  advance(86400000)
  assert.equal(await s.capture(scope,async()=>{throw Error('appliance unavailable')}),'failed')
  assert.equal((await s.list(scope,30)).snapshots.length,1)
})

test('cross-midnight reads and damaged files do not create fake days or overwrite evidence', async t => {
  const {store,folder,advance} = fixture(t)
  const s=store()
  assert.equal(await s.capture(scope,async()=>{advance(15*60000);return quote()}),'failed')
  assert.equal((await s.list(scope,30)).snapshots.length,0)
  const bad=path.join(folder,scope,'2026-12-31.json')
  fs.writeFileSync(bad,'broken')
  await s.capture(scope,async()=>quote(0))
  const history=await s.list(scope,7)
  assert.equal(history.unreadable,1)
  assert.equal(history.snapshots[0].rows[0].total,0)
  assert.equal(fs.readFileSync(bad,'utf8'),'broken')
})

test('background pricing reads policy and object inventories without pulling session history or point lists', async()=>{
  const calls=[]
  const input=await collectAzureCostInputs(async (endpoint)=>{
    calls.push(endpoint)
    if(endpoint.endsWith('/policy/vnet'))return {}
    const results=endpoint.endsWith('/policy/slaBased/virtualMachines')?[{id:'p',name:'SLA',isEnabled:true}]:[]
    return {results,totalCount:results.length}
  })
  assert.equal(input.policies[0].mode,'SLA')
  assert.deepEqual(input.warnings,[])
  assert.ok(!calls.some(endpoint=>/jobSessions|restorePoints|slaReport|policyTemplates|protectedItems/.test(endpoint)))
})
