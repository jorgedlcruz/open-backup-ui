// Open Backup UI v1.6.0
const fs = require('node:fs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText, file)

const {collectAzureInventory} = require('../lib/vbazure/collect.ts')

test('a protected object link preserves its exact ID through the page and API routes', () => {
  const {hrefFor,objectIdFromRoute} = require('../lib/vbazure/links.ts')
  const id = 'virtualMachines:vm-id_123'
  const segment = hrefFor('objects',{object:id}).split('/').at(-1)
  for (const input of [id,segment,segment.replace('%3A','%3a')]) {
    const apiSegment = encodeURIComponent(objectIdFromRoute(input))
    assert.equal(apiSegment,'virtualMachines%3Avm-id_123')
    assert.equal(decodeURIComponent(apiSegment),id)
  }
  for (const malformed of ['virtualMachines%253Avm','virtualMachines%3A..%2Fother','%']) {
    assert.equal(objectIdFromRoute(malformed),malformed)
  }
})
const {collectObjectDetail,readAzureRestorePoint} = require('../lib/vbazure/object-points.ts')
const {actionLabel, pointExport, pointList, policyHref, restoreHref, retainedPointSummary} = require('../lib/vbazure/object-view.ts')
const uid = n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const daysAgo = n=>new Date(Date.now()-n*86400000).toISOString()
const vm = {id:'virtualMachines:vm-id',resourceId:'vm-id',name:'Demo',type:'Virtual machine',policyIds:['policy-a']}
const protectedVm = {id:vm.resourceId,name:vm.name,osType:'Linux',vmSize:'Standard_A',totalSizeInGB:2,azureEnvironment:'AzureCloud',privateData:'never return this'}
const inventory = {policies:[{id:'policy-a',name:'Daily'}],sessions:[{id:'run-a',policyId:'policy-a'}],warnings:[]}
const point = {id:uid(1),pointInTime:daysAgo(55),resourceHashId:vm.resourceId,backupDestination:'AzureBlob',type:'Full',hasOsDisk:false,
  backupSizeBytes:0,jobSessionId:'run-a',gfsFlags:'Daily, Monthly',immutableTill:daysAgo(-5)}
const snapshot = {...point,id:uid(2),pointInTime:daysAgo(42),backupDestination:'Snapshot',gfsFlags:'None',backupSizeBytes:234}
const corrupt = {...point,id:uid(3),pointInTime:daysAgo(1),state:'Corrupted'}
function appliance(feeds={}) {
  const calls=[]
  const read = async (path,query={})=>{
    calls.push({path,query})
    const result = feeds[path] || []
    if (result instanceof Error) throw result
    if (!Array.isArray(result)) return result
    return {offset:query.Offset,results:result.slice(query.Offset,query.Offset+1),totalCount:result.length,limit:1}
  }
  return {read,calls}
}

test('Azure Protected Data preserves all-time per-kind counts and latest valid point without extra calls or changing the Atlas window', async()=>{
  const {read,calls}=appliance({
    '/api/v10/protectedItem/virtualMachines':[protectedVm],
    '/api/v10/restorePoints/virtualMachines':[point,snapshot,point,corrupt],
  })
  const data=await collectAzureInventory(read,{days:7})
  const [item] = data.objects
  assert.deepEqual(item.points.map(p=>p.id),[corrupt.id])
  assert.equal(item.retained.count,2)
  assert.equal(item.retained.corrupted,1)
  assert.deepEqual(item.retained.byKind,{Backup:1,Snapshot:1})
  assert.equal(item.retained.latest.id,snapshot.id)
  assert.equal(item.retained.latest.sizeBytes,234)
  assert.deepEqual(item.retained.gfs,['Daily','Monthly'])
  assert.equal(item.osType,'Linux')
  assert.equal(item.vmSize,'Standard_A')
  assert.equal(item.sizeBytes,2147483648)
  assert.equal(calls.filter(c=>c.path.includes('/virtualMachines/')).length,0)
})

test('all generations are paged by stable object ID, not name, with only supported source properties and point links',async()=>{
  const {read,calls}=appliance({
    '/api/v10/protectedItem/virtualMachines/vm-id':protectedVm,
    '/api/v10/restorePoints/virtualMachines':[point,{...point,id:uid(9),resourceHashId:'other-id',vmName:'Demo'},snapshot,point,corrupt],
  })
  const detail=await collectObjectDetail(read,inventory,vm)
  assert.deepEqual(detail.points.map(p=>p.id),[corrupt.id,snapshot.id,point.id])
  assert.equal(detail.object.pointsComplete,false)
  assert.deepEqual(detail.points.map(actionLabel),['Corrupted','Restore','Restore'])
  const oldest=detail.points.at(-1)
  assert.equal(oldest.sizeBytes,0)
  assert.equal(oldest.hasOsDisk,false)
  assert.equal(oldest.policyId,'policy-a')
  assert.deepEqual(oldest.gfs,['Daily','Monthly'])
  assert.ok(calls.slice(1).every(c=>c.query.VirtualMachineId===vm.resourceId && !('PointInTime' in c.query) && !('OnlyLatest' in c.query)))
  assert.doesNotMatch(JSON.stringify(detail),/never return this/)
  assert.equal(policyHref(vm.id,'policy-a','run-a'),'/vbazure/jobs/policy-a?session=run-a&object=virtualMachines%3Avm-id')
  assert.equal(restoreHref(vm.id,oldest.id),'/vbazure/restore?object=virtualMachines%3Avm-id&point='+oldest.id)
  const filtered=pointList(detail,new URLSearchParams('kind=Backup&kind=Archive&gfs=Monthly&status=Retained&q=daily'))
  assert.deepEqual(filtered.rows.map(p=>p.id),[point.id])
  const rows=pointExport(detail,filtered.rows)
  assert.equal(rows.length,1);assert.equal(rows[0]['GFS flags'],'Daily, Monthly');assert.equal(rows[0]['Size bytes'],0)
  assert.equal(rows[0]['Complete history'],false)
})

test('retained totals count snapshots separately and sum unique backup and archive files, never whole chains',async()=>{
  const full = {...point,backupSizeBytes:180,latestChainSizeBytes:240}
  const incremental = {...point,id:uid(4),type:'Incremental',backupSizeBytes:60,latestChainSizeBytes:240}
  const archive = {...point,id:uid(5),accessTier:'Archive',backupSizeBytes:100}
  const {read}=appliance({
    '/api/v10/protectedItem/virtualMachines/vm-id':protectedVm,
    '/api/v10/restorePoints/virtualMachines':[full,snapshot,incremental,archive,full,{...corrupt,backupSizeBytes:450}],
  })
  const detail=await collectObjectDetail(read,inventory,vm)
  const summary=retainedPointSummary(detail)
  assert.deepEqual(summary.byKind,{Snapshot:1,Backup:2,Archive:1,Continuous:0,Other:0})
  assert.equal(summary.retained,4)
  assert.equal(summary.latest.id,snapshot.id)
  assert.equal(summary.knownFiles,3)
  assert.equal(summary.backupBytes,340)
  assert.equal(summary.complete,true)
})

test('backup totals distinguish zero bytes, unknown file sizes and incomplete history',()=>{
  const summary=(sizes,pointsComplete=true)=>retainedPointSummary({object:{pointsComplete},points:[
    {kind:'Snapshot',sizeBytes:300},{kind:'Continuous',sizeBytes:500},...sizes.map(sizeBytes=>({kind:'Backup',sizeBytes})),
  ]})
  assert.equal(summary([]).backupBytes,0)
  assert.equal(summary([0]).complete,true)
  assert.equal(summary([0]).backupBytes,0)
  assert.equal(summary([undefined]).backupBytes,undefined)
  assert.equal(summary([],false).backupBytes,undefined)
  assert.equal(summary([24],false).complete,false)
  const partial=summary([15,undefined,5])
  assert.equal(partial.backupBytes,20)
  assert.equal(partial.complete,false)
  assert.equal(partial.knownFiles,2)
  assert.equal(partial.files,3)
})

test('authoritative restore validation rejects another owner, another point, invalid routes, expired authentication and malformed evidence',async()=>{
  const calls=[]
  const read=async p=>{calls.push(p);return point}
  const result=await readAzureRestorePoint(read,vm,point.id)
  assert.equal(result.source,'virtualMachines');assert.equal(result.destination,'AzureBlob')
  assert.deepEqual(calls,['/api/v10/restorePoints/virtualMachines/'+point.id])
  await assert.rejects(readAzureRestorePoint(read,vm,'../start'))
  await assert.rejects(readAzureRestorePoint(read,{...vm,id:'sql:vm-id'},point.id))
  assert.equal(calls.length,1)
  for (const data of [{...point,id:uid(9)},{...point,resourceHashId:'other'},{...point,pointInTime:null}]) {
    await assert.rejects(readAzureRestorePoint(async()=>data,vm,point.id))
  }
  for (const status of [401,409]) await assert.rejects(collectObjectDetail(async()=>{throw Object.assign(new Error(),{status})},inventory,vm),{status})
})

test('network, database, file and Cosmos points use their own resource keys, collections and filters',async()=>{
  for (const [family,endpoint,type,key,filter] of [
    ['vnet','vnets','Virtual network','subscriptionId','SubscriptionId'],
    ['sql','sql','Azure SQL','databaseId','DatabaseId'],
    ['fileShares','fileShares','File share','fileShareId','FileShareId'],
    ['postgresFlexible','postgresFlexible','PostgreSQL','serverId','ServerId'],
    ['cosmosDb','cosmosDb/continuous','Cosmos DB','accountId','CosmosDbAccountId'],
  ]) {
    const item={...vm,id:family+':resource',resourceId:'resource',type}
    const owner=family==='vnet'?'subscription-id':item.resourceId
    const raw={...point,[key]:owner}
    const {read,calls}=appliance({
      ['/api/v10/protectedItem/'+family+'/resource']:{id:'resource'},
      '/api/v10/protectedItem/vnet':[{id:'resource',subscriptionId:owner}],
      ['/api/v10/restorePoints/'+endpoint]:[raw],
      ['/api/v10/restorePoints/'+endpoint+'/'+point.id]:raw,
      ['/api/v10/restorePoints/cosmosDb/repository/'+point.id]:Object.assign(new Error(),{status:404}),
    })
    const detail=await collectObjectDetail(read,inventory,item)
    assert.equal(detail.points[0].source,endpoint)
    assert.equal(calls.find(c=>c.path==='/api/v10/restorePoints/'+endpoint).query[filter],owner)
    assert.equal((await readAzureRestorePoint(read,item,point.id)).source,endpoint)
  }
})
