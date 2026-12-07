// Open Backup UI v1.4.0
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2020, esModuleInterop:true},
}).outputText,filename)
const {loadVbrRecoveryEvidence} = require('../lib/overview/vbr-recovery-evidence.ts')
const {TopologyRequestError} = require('../lib/topology/load.ts')
const id = n => 'be9741aa-89eb-4694-8aba-' + String(n).padStart(12,'0')
const now = new Date('2026-11-30T12:10:00Z')
const endTime = '2026-11-30T12:00:00Z'
const parent = (n,patch={}) => ({id:id(n), sessionType:'SureBackup', result:{result:'Success'}, endTime, ...patch})
const task = (n,patch={}) => ({id:id(n), sessionId:id(999), type:'Backup', sessionType:'SureBackup', state:'Stopped', status:'Success',
  result:{result:'Success'}, platformType:'VMware', endTime, name:'VM '+n,...patch})
const page = items=>({data:items,pagination:{total:items.length,skip:0,count:items.length,limit:200}})
const sourceKey = 'a'.repeat(64)
const urlOf = path => new URL(path,'https://vbr.invalid')
const call = read => loadVbrRecoveryEvidence(path => urlOf(path).searchParams.getAll('typeFilter').includes('RestoreVm') ? page([]) : read(path),1,now,sourceKey)

// These fixtures use the native restore-session schema from Recovery Center and no mount inventory.
const session = (n,type,patch={}) => ({id:id(n),sessionType:type,name:'Recovery '+n,
  creationTime:'2026-11-30T10:00:00Z',endTime,state:'Stopped',result:{result:'Success'},...patch})
const restoreEvidence = reader => loadVbrRecoveryEvidence((path,revision) => {
  const url = urlOf(path)
  if (url.pathname.endsWith('/taskSessions') || url.searchParams.get('typeFilter') === 'SureBackup') return page([])
  return reader(url,revision)
},1,now,sourceKey)

test('SureBackup requires a named completed VM task, excludes canceled, scan and unrelated activity, and respects completion time',async()=>{
  const samples=[task(1),task(2,{status:'Warning'}),task(3,{result:{result:'Failed'}}),task(4,{state:'Working'}),
    task(5,{result:{result:'Success',isCanceled:true}}),task(6,{type:'Antivirus'}),task(7,{sessionType:'SureBackupContentScan'}),
    task(8,{platformType:'WindowsPhysical'}),task(9,{objectType:'Database'}),task(10,{sessionType:'BackupJob'}),
    task(11,{endTime:'2026-11-28T11:00:00Z'}),task(12,{endTime:'2026-12-01T00:00:00Z'}),task(13,{sessionId:id(998),objectType:'VM',platformType:null})]
  const actual=await call(async raw=>{
    const url=new URL(raw,'https://vbr.invalid')
    assert.equal(url.searchParams.get('orderColumn'),'EndTime')
    assert.ok(url.searchParams.has('endedAfterFilter'))
    if(url.pathname==='/api/v1/sessions') return page([parent(999,{result:{result:'Warning'}})])
    assert.equal(url.pathname,'/api/v1/taskSessions')
    assert.equal(url.searchParams.get('sessionTypeFilter'),'SureBackup')
    return page(samples)
  })
  assert.equal(actual.complete,true)
  assert.deepEqual(actual.rows.map(row=>[row.name,row.href,row.category,row.kind]),[
    ['VM 1','/vbr/sessions/'+id(999),'vbr-vms','vm-verified'], ['VM 13','/vbr/sessions/'+id(998),'vbr-vms','vm-verified']])
})

test('empty source is complete, and a successful job on its own produces no VM pass',async()=>{
  assert.deepEqual(await call(async()=>page([])),{rows:[],complete:true,warnings:[]})
  const empty=await call(async path=>page(path.startsWith('/api/v1/sessions?') ? [parent(3)] : []))
  assert.deepEqual(empty.rows,[])
  assert.equal(empty.complete,false)
  assert.match(empty.warnings.join(),/VM-level/)
})

test('parent fallback verifies native ownership; resolves a missing VM class through an exact restore point only',async()=>{
  const actual=await call(async path=>{
    if(path.startsWith('/api/v1/taskSessions?')) return page([])
    if(path.startsWith('/api/v1/sessions?')) return page([parent(999)])
    if(path.startsWith('/api/v1/sessions/'+id(999)+'/')) return page([
      task(1,{sessionType:null}), task(2,{sessionId:id(8)}),task(3,{sessionType:'BackupJob'}),
      task(4,{platformType:null,restorePointId:id(34)}),task(5,{platformType:null,restorePointId:id(35)})])
    if(path.endsWith(id(34))) return {id:id(34),platformName:'HyperV',name:'Actual verified VM'}
    if(path.endsWith(id(35))) return {id:id(44),platformName:'VMware',name:'Different VM'}
    assert.fail('Unanticipated path')
  })
  assert.deepEqual(actual.rows.map(row=>row.name),['VM 1','Actual verified VM'])
  assert.equal(actual.complete,false)
})

test('paginates according to the advertised server limit, and a later permission denial discards partial records',async()=>{
  const makeRead = deny=>async path=>{
    if(path.startsWith('/api/v1/sessions?')) return page([])
    const offset=Number(new URL(path,'https://vbr.invalid').searchParams.get('skip'))
    if(offset && deny) throw new TopologyRequestError('Denied',403)
    return {data:[task(offset+1)],pagination:{skip:offset,limit:1,count:1,total:2}}
  }
  assert.equal((await call(makeRead(false))).rows.length,2)
  const denied=await call(makeRead(true))
  assert.deepEqual(denied.rows,[])
  assert.equal(denied.complete,false)
  assert.match(denied.warnings.join(),/SureBackup history/)
})

test('Recovery Center history includes FLR, VM, and other native recovery session types with the reported status and source-bound link',async()=>{
  const samples = [
    session(1,'FileLevelRestore',{platformName:'WindowsPhysical',name:'Guest files'}),
    session(2,'RestoreVm',{result:{result:'Failed'}}),
    session(3,'ApplicationLevelRestore',{result:{result:'Warning'}}),
    session(4,'LinuxFileLevelRestore',{platformName:'VMware',endTime:null,state:'Working'}),
    session(5,'EntraIdRestore',{result:{result:'Success',isCanceled:true}}),
    session(6,'NasRestore',{result:null}), session(7,'FailoverPlan',{name:null}),
    session(8,'BackupJob'),session(9,'ReplicaJob'),session(10,'SureBackup'),session(11,'SureBackupContentScan'),
    session(12,'DiskRestore',{endTime:'2026-11-29T12:09:59Z'}),
    session(13,'UnstructuredDataBrowse',{endTime:'2026-12-01T00:00:00Z'}),
    session(14,'FileLevelRestore',{endTime:null,state:'Idle'}),
  ]
  const columns = new Set()
  const evidence = await restoreEvidence(async(url,revision)=>{
    assert.equal(url.pathname,'/api/v1/sessions')
    assert.equal(revision,'1.3-rev2')
    const types=url.searchParams.getAll('typeFilter')
    for (const type of ['RestoreVm','FileLevelRestore','LinuxFileLevelRestore','FailoverPlan','NasRestore']) assert.ok(types.includes(type))
    for (const type of ['BackupJob','ReplicaJob','SureBackup']) assert.ok(!types.includes(type))
    const column = url.searchParams.get('orderColumn'), prefix = column === 'EndTime' ? 'ended' : 'created'
    columns.add(column)
    assert.equal(url.searchParams.get(prefix+'AfterFilter'),'2026-11-29T12:09:59.999Z')
    assert.equal(url.searchParams.get(prefix+'BeforeFilter'),'2026-11-30T12:10:00.001Z')
    return page(samples) // Simulate a server that also returns unrelated types and dates.
  })
  assert.deepEqual(columns,new Set(['CreationTime','EndTime']))
  assert.equal(evidence.complete,true)
  assert.equal(evidence.rows.length,8)
  const byId = n=>evidence.rows.find(row=>row.id==='recovery:'+id(n))
  const first=byId(1)
  assert.deepEqual([first.kind,first.name,first.sessionType,first.status,first.category,first.href],
    ['recovery-session','Guest files','FileLevelRestore','Success','vbr-computers','/vbr/recovery-center/'+id(1)+'?sourceKey='+sourceKey])
  assert.deepEqual([byId(2).status,byId(3).status,byId(4).status,byId(5).status,byId(6).status,byId(14).status],
    ['Failed','Warning','Working','Canceled','Stopped','Idle'])
  assert.deepEqual([byId(2).category,byId(3).category,byId(4).category,byId(5).category,byId(6).category,byId(7).category],
    ['vbr-vms','vbr-applications','vbr-vms','vbr-entra','vbr-unstructured',undefined])
  assert.equal(byId(7).name,id(7))
  assert.equal(byId(4).at,'2026-11-30T10:00:00.000Z')
})

test('includes a restore begun before the window when it finishes inside, and paginates with the source limit',async()=>{
  const evidence = await restoreEvidence(async url=>{
    if (url.searchParams.get('orderColumn') === 'CreationTime') return page([])
    const offset=Number(url.searchParams.get('skip'))
    return {data:offset < 2 ? [session(offset+1,'RestoreVm',{creationTime:'2026-11-01T00:00:00Z'})] : [],
      pagination:{skip:offset,limit:1}}
  })
  assert.equal(evidence.complete,true)
  assert.equal(evidence.rows.length,2)
  assert.ok(evidence.rows.every(row=>row.at===new Date(endTime).toISOString()))
})

test('older sources fall back to Recovery Center’s legacy list while filtering by the same registry',async()=>{
  const evidence = await restoreEvidence(async (url,revision)=>{
    if (revision !== '1.3-rev1') throw new TopologyRequestError('Unsupported session filters',502)
    assert.equal(url.pathname,'/api/v1/sessions')
    assert.equal(url.searchParams.has('typeFilter'),false)
    return page([session(1,'BackupJob'),session(2,'InstantRecovery')])
  })
  assert.deepEqual(evidence.rows.map(row=>row.sessionType),['InstantRecovery'])
  assert.equal(evidence.complete,true)
})

test('restore history caps pages, retains proven rows on upstream failure, and propagates authorization failures',async()=>{
  let requests=0
  const read=error=>async url=>{
    if (url.searchParams.get('orderColumn') === 'CreationTime') return page([])
    requests++
    const offset=Number(url.searchParams.get('skip'))
    if (error && offset) throw error
    return {data:[session(offset+1,'RestoreVm')],pagination:{skip:offset,count:1,total:100}}
  }
  const capped=await restoreEvidence(read())
  assert.ok(requests<100)
  assert.equal(capped.rows.length,requests)
  assert.equal(capped.complete,false)
  const interrupted=await restoreEvidence(read(new TopologyRequestError('Unavailable',502)))
  assert.equal(interrupted.rows.length,1)
  assert.match(interrupted.warnings.join(' '),/VBR recovery session history/)
  const denied=await restoreEvidence(read(new TopologyRequestError('Denied',403)))
  assert.deepEqual(denied.rows,[])
  assert.equal(denied.complete,false)
  assert.match(denied.warnings.join(),/VBR recovery session history/)
  await assert.rejects(restoreEvidence(read(new TopologyRequestError('Expired',401))),e=>e.status===401)
})

test('returns only independently authorized evidence when one source of history denies access',async()=>{
  const restricted = (denied,code=403) => loadVbrRecoveryEvidence(async path => {
    const url=urlOf(path)
    const sureBackup=url.pathname.endsWith('/taskSessions') || url.searchParams.get('typeFilter')==='SureBackup'
    const feed=sureBackup?'verification':'recovery'
    if (denied.includes(feed)) throw new TopologyRequestError('Denied',code)
    if (url.pathname.endsWith('/taskSessions')) return page([task(1)])
    if (sureBackup) return page([parent(999)])
    return page([session(4,'FileLevelRestore')])
  },1,now,sourceKey)
  const recoveries=await restricted(['verification'])
  assert.deepEqual(recoveries.rows.map(row=>row.sessionType),['FileLevelRestore'])
  assert.equal(recoveries.complete,false)
  assert.deepEqual(recoveries.warnings,['SureBackup history is incomplete for this period.'])
  const verification=await restricted(['recovery'])
  assert.deepEqual(verification.rows.map(row=>row.kind),['vm-verified'])
  assert.deepEqual(verification.warnings,['VBR recovery session history is incomplete for this period.'])
  await assert.rejects(restricted(['verification','recovery']),error=>error.status===403)
  await assert.rejects(restricted(['verification'],401),error=>error.status===401)
})
