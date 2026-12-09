// Open Backup UI v1.5.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const ts=require('typescript')
const fs=require('node:fs')
require.extensions['.ts']=(module,file)=>module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true},
}).outputText,file)
const {collectVbrHistoryOwners,readVbrHistoryOwners,readVbrOwnerJobs}=require('../lib/overview/vbr-history-owners.ts')
const {TopologyRequestError}=require('../lib/topology/load.ts')
const id=i=>'a0000000-0000-0000-0000-'+String(i).padStart(12,'0')
const all=data=>({data,available:true,complete:true})
const snapshot=(data=[])=>({data,objectsComplete:true,backups:all([])})

test('counts proven original and copy jobs by native IDs including disabled, first-run and retained-only jobs',()=>{
  const object={id:id(1),backupId:id(90).toUpperCase(),jobId:id(11).toUpperCase(),repositoryId:id(70)}
  const vm={objectId:'vm-101',hostName:'server-a',platform:'VSphere'}
  const jobs=all([
    {id:id(19),primaryJobId:id(18)}, {id:id(18),sourceObjects:{includes:{jobs:[{id:id(12)}]}}},
    {id:id(12),virtualMachines:{includes:[vm]},isDisabled:true},
    {id:id(13),storage:{tenantId:id(40)}}, {id:id(14),computers:[{id:id(41)}]},
    {id:id(15),sourceObjects:{includes:{repositories:[{id:id(70)}]}}},
    {id:id(16),sourceBackupId:id(90)}, {id:id(17),objects:[{fileServerId:id(42)}]},
    {id:id(20),objects:{includes:[vm]}},{id:id(21),tenant:{tenantId:id(40)}},
  ])
  const backups=all([{id:id(90),jobId:id(10)}, {id:id(91),objectsCount:1,jobId:id(22)}])
  const result=collectVbrHistoryOwners(snapshot([object]),jobs,backups)
  assert.deepEqual([...result.jobIds].sort(),Array.from({length:13},(_,i)=>id(i+10)))
  assert.equal(result.complete,true)
})

test('ignores orphan/cyclic copies, target repositories, excluded VMs, and similar names',()=>{
  const vm={objectId:'vm-11',hostName:'same-host',platform:'VSphere'}
  const jobs=all([{id:id(1),name:'looks like a workload'}, {id:id(2),storage:{backupRepositoryId:id(60)}},
    {id:id(3),primaryJobId:id(4)},{id:id(4),primaryJobId:id(3)},
    {id:id(5),virtualMachines:{includes:[vm],excludes:{vms:[vm]}}},
    {id:id(6),sourceObjects:{includes:{repositories:[{id:id(60)}]}}}])
  const result=collectVbrHistoryOwners(snapshot([]),jobs,all([{id:id(99),name:'looks like a workload',jobId:id(9),repositoryId:id(60),objectsCount:0}]))
  assert.equal(result.available,true)
  assert.equal(result.jobIds.size,0)
})

test('derives job sections from protected objects and verified copy sources; mixed sections stay unclassified',()=>{
  const data=[
    {id:id(1),jobId:id(11),backupId:id(91),repositoryId:id(70),platformName:'AWS',type:'ExternalPlatformValue5'},
    {id:id(2),jobId:id(12),backupId:id(92),repositoryId:id(70),platformName:'AWS',type:'ExternalPlatformValue6'},
    {id:id(3),jobId:id(13),platformName:'VMware',type:'VM'},
  ]
  const jobs=all([
    {id:id(23),primaryJobId:id(22)},
    {id:id(22),sourceObjects:{includes:{jobs:[{id:id(11)},{id:id(12)}]}}},
    {id:id(20),sourceBackupId:id(91)},
    {id:id(24),sourceObjects:{includes:{jobs:[{id:id(11)},{id:id(13)}]}}},
    {id:id(25),sourceObjects:{includes:{repositories:[{id:id(70)}]}}},
    {id:id(26),type:'CloudBackupAzure',sources:[{entityId:id(50)}]},
  ])
  const result=collectVbrHistoryOwners(snapshot(data),jobs,all([{id:id(91),jobId:id(14),objectsCount:1}]))
  const kinds=result.jobCategories
  assert.equal(kinds.get(id(11)),'vbr-aws-vpc')
  assert.equal(kinds.get(id(12)),'vbr-aws-efs')
  assert.equal(kinds.get(id(13)),'vbr-vms')
  assert.equal(kinds.get(id(14)),'vbr-aws-vpc')
  assert.equal(kinds.get(id(20)),'vbr-aws-vpc')
  for (const n of [22,23,25,26]) assert.equal(kinds.get(id(n)),'vbr-iaas-other')
  assert.equal(result.jobIds.has(id(24)),true)
  assert.equal(kinds.has(id(24)),false)
})

test('unavailable sources do not produce a complete zero, and partial evidence can identify an owned job',()=>{
  const missing={data:[],complete:false,available:false}
  assert.equal(collectVbrHistoryOwners(undefined,missing,missing).available,false)
  const result=collectVbrHistoryOwners(undefined,all([{id:id(1),storage:{tenantId:id(2)}}]),missing)
  assert.equal(result.complete,false)
  assert.ok(result.jobIds.has(id(1)))
})

test('denied job catalogues propagate the access error',async()=>{
  async function raw(path){
    if(path.startsWith('/api/v1/jobs?'))throw new TopologyRequestError('denied',403)
    return path.endsWith('serverInfo')?{buildVersion:'13.0.1.180'}:{data:[],pagination:{total:0,skip:0,count:0,limit:200}}
  }
  await assert.rejects(readVbrHistoryOwners(raw,'server','owner-denied',new AbortController().signal,'1.3-rev2'),e=>e.status===403)
})

test('job catalogue advances by native slot width even through empty pages',async()=>{
  const offsets=[]
  const read=async(path)=>{
    const skip=Number(new URL(path,'https://vbr.invalid').searchParams.get('skip'));offsets.push(skip)
    const values=skip===0?[1,2,3,4,5,6]:skip===10?[]:[9,10,11]
    return {data:values.map(i=>({id:id(i)})),pagination:{total:30,limit:10,skip,count:values.length}}
  }
  const jobs=await readVbrOwnerJobs(read)
  assert.deepEqual(offsets,[0,10,20])
  assert.equal(jobs.complete,true)
  assert.equal(jobs.data.length,9)
})

test('job catalogue reports conflicting pages as partial',async()=>{
  const read=async(path)=>{
    const skip=Number(new URL(path,'https://vbr.invalid').searchParams.get('skip'))
    return {data:[{id:id(1)}],pagination:{total:4,limit:2,skip,count:1}}
  }
  const jobs=await readVbrOwnerJobs(read)
  assert.equal(jobs.complete,false)
  assert.equal(jobs.data.length,1)
})
