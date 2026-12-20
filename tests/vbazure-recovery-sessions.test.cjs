// Open Backup UI v1.6.0
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { test } = require('node:test')
const ts = require('typescript')
require.extensions['.ts'] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText,file)
const {collectRecoverySessions,isAzureRecoveryType,recoverySessionHref,recoveryRow}=require('../lib/vbazure/recovery-sessions.ts')
const {collectAzureInventory}=require('../lib/vbazure/collect.ts')
const id = n=>'12345678-1234-4123-8123-'+String(n).padStart(12,'0')
const now = new Date('2026-12-18T10:00:00Z')
function row(n,type,fields={}) {
  return {id:id(n),type,status:'Success',executionStartTime:'2026-12-17T00:00:00Z',...fields}
}
function feed(records,limit=500) {
  const calls=[]
  async function read(path) {
    const url=new URL(path,'https://fixture.invalid')
    calls.push(url)
    assert.equal(url.pathname,'/api/v10/jobSessions')
    const offset=Number(url.searchParams.get('Offset'))
    return {totalCount:records.length,offset,limit,results:records.slice(offset,offset+limit)}
  }
  return {read,calls}
}

test('one filtered query includes restore, file recovery and retrieval sessions with capped pagination and UTC boundaries', async()=>{
  const {read,calls}=feed([
    row(1,'RestoreVms',{executionStartTime:'2026-12-12T00:00:00Z',restoreJobInfo:{backupPolicyDisplayName:'ERP',reason:'private-reason'}}),
    row(2,'RestoreDisks',{executionStartTime:'2026-12-11T23:59:59Z'}),
    row(3,'FileLevelRestore',{status:'Running',fileLevelRestoreJobInfo:{vmName:'App',flrLink:'private-link',initiator:'private-user',isFlrSessionReady:true}}),
    row(4,'SqlRestorePointDataRetrieval',{status:'Pending',restorePointDataRetrievalJobInfo:{sqlRestorePointId:'recovery-point',instanceName:'DB'}}),
    row(5,'FileShareFileRestore',{status:'Canceled',fileShareFileLevelRestoreJobInfo:{fileShareName:'Documents',flrLink:'private-link'}}),
  ],2)
  const report=await collectRecoverySessions(read,7,now)
  assert.equal(report.complete,true)
  assert.deepEqual(calls.map(url=>url.searchParams.get('Offset')),['0','2','4'])
  for (const url of calls) {
    assert.equal(url.searchParams.get('FromUtc'),'2026-12-11T23:59:59Z')
    assert.equal(url.searchParams.get('ToUtc'),'2026-12-18T10:00:01Z')
    assert.deepEqual(url.searchParams.getAll('Expand'),['RestoreParameters','DataRetrievalParameters'])
    const types=url.searchParams.getAll('Types')
    assert.equal(types.length,15)
    assert.ok(types.includes('ConfigurationRestoreStatus'))
    assert.ok(types.every(isAzureRecoveryType))
    assert.ok(types.includes('RestoreVms') && types.includes('FileShareFileRestore') && types.includes('PostgresFlexibleServerRestorePointDataRetrieval'))
    assert.ok(!types.includes('PolicyBackup'))
  }
  assert.deepEqual(report.rows.map(r=>r.id),[id(3),id(4),id(5),id(1)])
  assert.equal(report.rows[0].resource,'App')
  assert.equal(report.rows[0].filesReady,true)
  assert.equal(report.rows[1].pointId,'recovery-point')
  assert.equal(report.rows[1].status,'running')
  assert.equal(report.rows[2].resource,'Documents')
  assert.equal(report.rows[2].status,'failed')
  assert.equal(report.rows[3].policy,'ERP')
  assert.doesNotMatch(JSON.stringify(report),/private-|flrLink|initiator/)
  assert.equal(recoverySessionHref('a:b',id(3)),'/vbazure/restore?source=a%3Ab&session='+id(3))
})

test('all retained sessions include finished VM placement, closed mounts and configuration restores without date bounds',async()=>{
  const point='2025-03-04T10:11:00Z'
  const vm=row(1,'RestoreVms',{
    executionStartTime:'2025-03-04T11:00:00Z',executionStopTime:'2025-03-04T11:02:00Z',
    regions:['UK West','https://private-field'],restoreJobInfo:{reason:'private-note',tenantId:'private-id'},
    _embeddedResources:{vmRestoreParameters:{
      sourceVmName:'Server2',restorePointCreatedDateUtc:point,backupPolicyDisplayName:'Production',initiator:'private-user',
      configParameters:{virtualMachine:{name:'Server2-restored',region:'UK West',networkSecurityGroupName:'private-network'},
        disks:[{name:'private-disk',region:'UK West'}]},
    }},
    _links:{self:'https://private-link'},saved:true,
  })
  const {read,calls}=feed([
    vm,row(2,'ConfigurationRestoreStatus',{status:'Error'}),
    row(3,'FileLevelRestore',{status:'Canceled',fileLevelRestoreJobInfo:{vmName:'Server2',isFlrSessionReady:true,flrLink:'private-link'}}),
    row(4,'FileLevelRestore',{status:'Running',executionStopTime:point,fileLevelRestoreJobInfo:{isFlrSessionReady:true}}),
  ],2)
  const report=await collectRecoverySessions(read,'all',now)
  assert.equal(report.complete,true)
  assert.equal(report.rows.length,4)
  for (const url of calls) {
    assert.equal(url.searchParams.has('FromUtc'),false)
    assert.equal(url.searchParams.has('ToUtc'),false)
    assert.deepEqual(url.searchParams.getAll('Expand'),['RestoreParameters','DataRetrievalParameters'])
  }
  const restored=report.rows.find(x=>x.id===vm.id)
  assert.deepEqual(restored,recoveryRow(vm))
  assert.equal(restored.resource,'Server2')
  assert.equal(restored.target,'Server2-restored')
  assert.equal(restored.policy,'Production')
  assert.equal(restored.status,'success')
  assert.equal(restored.end,'2025-03-04T11:02:00.000Z')
  assert.equal(restored.pointTime,'2025-03-04T10:11:00.000Z')
  assert.deepEqual(restored.regions,['UK West'])
  assert.ok(report.rows.every(x=>!x.filesReady && !x.saved))
  assert.doesNotMatch(JSON.stringify(report),/private-|flrLink|initiator|tenantId|_links/)
})

test('single session mapping rejects foreign types and invalid identities, and extracts disk and database names safely',()=>{
  assert.equal(recoveryRow(row(1,'PolicyBackup')),undefined)
  assert.equal(recoveryRow(row(1,'RestoreVms',{id:'../secret'})),undefined)
  const disk=recoveryRow(row(1,'RestoreDisks',{_embeddedResources:{vmRestoreParameters:{
    sourceVmName:'App',configParameters:{disks:[{name:'App-data',region:'Central US'}]},
  }}}))
  assert.equal(disk.resource,'App')
  assert.equal(disk.target,'App-data')
  assert.deepEqual(disk.regions,['Central US'])
  const db=recoveryRow(row(2,'SqlRestore',{status:'Warning',_embeddedResources:{sqlRestoreParameters:{
    configParameters:{database:{sourceDatabaseName:'DB',databaseName:'Copy'}},
  }}}))
  assert.equal(db.status,'warning')
  assert.equal(db.resource,'DB')
  assert.equal(db.target,'Copy')
})

test('older appliances rejecting expansion still page filtered history, without hiding access or source changes',async()=>{
  const records=[row(1,'FileLevelRestore'),row(2,'RestoreVms')]
  const {read,calls}=feed(records,1)
  let attempts=0
  const history=await collectRecoverySessions(async path=>{
    attempts++
    if(path.includes('Expand=')) throw Object.assign(Error('unsupported'),{status:400})
    return read(path)
  },'all',now)
  assert.equal(history.complete,true)
  assert.equal(history.rows.length,2)
  assert.equal(attempts,3)
  assert.deepEqual(calls.map(c=>c.searchParams.get('Offset')),['0','1'])
  assert.ok(calls.every(c=>c.searchParams.getAll('Types').length===15))
  for (const status of [401,403,409]) {
    let requests=0
    await assert.rejects(collectRecoverySessions(async()=>{requests++;throw Object.assign(Error(),{status})},'all',now),{status})
    assert.equal(requests,1)
  }
  await assert.rejects(collectRecoverySessions(async path=>{
    throw Object.assign(Error(),{status:path.includes('Expand=')?400:403})
  },7,now),{status:403})
})

test('empty recovery history is distinct from failed or ignored filters, and expired sessions abort the read',async()=>{
  const empty=feed([])
  const result=await collectRecoverySessions(empty.read,30,now)
  assert.equal(result.complete,true);assert.equal(result.rows.length,0);assert.equal(empty.calls.length,1)
  const broad=feed([row(1,'PolicyBackup'),row(2,'VnetGranularRestore'),row(3,'PolicySnapshot')],2)
  const partial=await collectRecoverySessions(broad.read,30,now)
  assert.equal(partial.complete,false)
  assert.deepEqual(partial.rows.map(s=>s.type),['VnetGranularRestore'])
  assert.equal(broad.calls.length,1)
  const failed=await collectRecoverySessions(async()=>{throw Error('private-upstream')},30,now)
  assert.equal(failed.complete,false);assert.doesNotMatch(JSON.stringify(failed),/private-upstream/)
  await assert.rejects(collectRecoverySessions(async()=>{throw Object.assign(Error(),{status:401})},7,now),{status:401})
})

test('recovery activity remains outside the protection metrics',async()=>{
  const at=new Date(Date.now()-10000).toISOString()
  const sessions=['PolicyBackup','RestoreVms','FileLevelRestore','CosmosDbRestorePointDataRetrieval','PostgresFlexibleServerRestore']
    .map((type,n)=>row(n,type,{executionStartTime:at}))
  const data=await collectAzureInventory(async path=>{
    const results=path==='/api/v10/jobSessions'?sessions:[]
    return {results,totalCount:results.length,offset:0}
  })
  assert.deepEqual(data.sessions.map(session=>session.id),[id(0)])
})
