// Open Backup UI v1.4.0
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true},
}).outputText, filename)
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {loadVbrHistory, loadVbmHistory} = require('../lib/overview/load-history.ts')
const {parseHistoryQuery, mergeHistory} = require('../lib/overview/history.ts')
const {createHistoryCache} = require('../lib/overview/history-cache.ts')
const {TopologyRequestError} = require('../lib/topology/load.ts')
const now = new Date('2026-11-28T12:15:00Z')
const id = n => 'be9741aa-89eb-4694-8aba-' + String(n).padStart(12, '0')
const session = (n, extra) => ({
  id: id(n), sessionType: 'BackupJob', name: 'Nightly backup', state: 'Stopped',
  creationTime: '2026-11-25T23:50:00Z', result: {result: 'Success'}, ...extra,
})

test('history can mount outside the Connect provider with zero, one or both selected platforms', t => {
  const React = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const Module = require('node:module')
  const path = require('node:path')
  const resolve = Module._resolveFilename
  t.mock.method(Module, '_resolveFilename', function (name, ...args) {
    return resolve.call(this, name.startsWith('@/') ? path.join(__dirname, '..', name.slice(2)) : name, ...args)
  })
  const {useProtectionHistory} = require('../hooks/use-protection-history.ts')
  function History({sources}) {
    const {loading, available} = useProtectionHistory('jobs', 14, sources)
    return React.createElement('span', {}, loading ? 'loading' : available ? 'available' : 'no sources')
  }
  for (const sources of [[], ['vbr'], ['vbm'], ['vbr', 'vbm']]) {
    const html = renderToStaticMarkup(React.createElement(History, {sources}))
    assert.equal(html, sources.length ? '<span>loading</span>' : '<span>no sources</span>')
  }
})

test('VBR job history uses exact UTC calendar days, backup types, and terminal outcomes', async () => {
  let path
  const data = [
    session(1, {creationTime: '2026-11-22T01:00:00+01:00'}),
    session(2, {creationTime: '2026-11-21T23:59:59.999Z'}),
    session(3, {creationTime: '2026-11-28T12:16:00Z'}),
    session(4, {state: 'Working', result: {result: 'Failed'}}),
    session(5, {sessionType: 'RestoreVm'}),
    session(6, {result: {result: 'Failed', isCanceled: true}}),
    session(7, {result: {result: 'Warning'}, sessionType: 'BackupCopyJob'}),
  ]
  const result = await loadVbrHistory(async p => {path = new URL(p, 'https://example.invalid'); return {data}}, 'jobs', 7, now)
  assert.equal(path.pathname, '/api/v1/sessions')
  assert.equal(path.searchParams.get('createdAfterFilter'), '2026-11-21T23:59:59.999Z')
  assert.equal(result.complete, true)
  assert.deepEqual(result.rows.map(r => r.outcome), ['success', 'other', 'other', 'warning'])
  assert.equal(result.rows[0].startedAt, '2026-11-22T00:00:00.000Z')
  assert.equal(result.rows[0].href, '/vbr/sessions/' + id(1))
})

test('object history reads native paged tasks directly, keeps separate attempts and actual task results', async () => {
  const calls = []
  const task = (n, extra = {}) => session(n, {sessionId: id(100), type: 'Backup', name: 'vm01', ...extra})
  const result = await loadVbrHistory(async path => {
    const url = new URL(path, 'https://example.invalid')
    assert.equal(url.pathname, '/api/v1/taskSessions')
    calls.push(url.searchParams.get('skip'))
    return {pagination: {total: 4}, data: calls.length === 1 ? [task(1), task(2, {result: {result: 'Failed'}})] : [task(3, {type: 'Restore'}), task(4, {sessionType: 'MalwareDetection'})]}
  }, 'objects', 14, now)
  assert.deepEqual(calls, ['0', '2'])
  assert.equal(result.complete, true)
  assert.deepEqual(result.rows.map(r => [r.id, r.name, r.outcome, r.href]), [
    ['vbr:' + id(1), 'vm01', 'success', '/vbr/sessions/' + id(100)],
    ['vbr:' + id(2), 'vm01', 'failed', '/vbr/sessions/' + id(100)],
  ])
})

test('VBR day details carry only each eligible run or task message and full-period history stays compact', async () => {
  const {loadHistoryDetailPage} = require('../lib/overview/load-history-detail-page.ts')
  const job = id(50), parent = id(51), day = '2026-11-25'
  const eligible = {available:true, complete:true, jobIds:new Set([job]), parentIds:new Set([parent])}
  const messages = [
    session(51,{jobId:job,result:{result:'Failed',message:'  Could not read <disk 2>.  '}}),
    session(52,{jobId:id(99),result:{result:'Warning',message:'Unrelated job'}}),
    session(53,{jobId:job,creationTime:'2026-11-24T10:00:00Z',result:{result:'Warning',message:'Different day'}}),
  ]
  let reads = 0
  const read = async () => {reads++; return {data:messages,pagination:{total:messages.length}}}
  const detail = await loadHistoryDetailPage(read,'jobs',7,now,0,undefined,day,eligible,0)
  assert.equal(reads,1)
  assert.deepEqual(detail.rows.map(row=>[row.outcome,row.resultMessage,row.href]),
    [['failed','Could not read <disk 2>.','/vbr/sessions/'+parent]])
  const full = await loadVbrHistory(read,'jobs',7,now,undefined,undefined,eligible)
  assert.ok(full.rows.every(row=>!Object.hasOwn(row,'resultMessage')))
  const tasks = await loadHistoryDetailPage(async()=>({data:[
    session(54,{sessionId:parent,type:'Backup',result:{result:'Warning',message:'Replica is still syncing'}}),
    session(55,{sessionId:id(99),type:'Backup',result:{result:'Failed',message:'Unrelated task'}}),
  ]}), 'objects',7,now,0,undefined,day,eligible)
  assert.deepEqual(tasks.rows.map(row=>[row.resultMessage,row.href]),[['Replica is still syncing','/vbr/sessions/'+parent]])
})

test('Microsoft 365 day details retain meaningful native text and session links without fetching logs', async () => {
  const job = id(80), day = '2026-11-25', calls = []
  const read = async path => {
    const {pathname} = new URL(path,'https://example.invalid')
    calls.push(pathname)
    if(pathname==='/v8/Jobs') return {results:[{id:job,name:'Exchange'}]}
    assert.equal(pathname,'/v8/JobSessions')
    const run = (n,status,details)=>({id:id(n),jobId:job,jobType:'Backup',creationTime:day+'T10:00:00Z',status,details})
    return {results:[run(81,'Failed','Unable to connect to the proxy'),run(82,'Running','  Waiting for a worker.  '),
      run(83,'Warning','x'.repeat(1022)+'😀😀'),run(84,'Warning','   '),run(85,'Warning',{unexpected:'shape'}),
      run(86,'Warning',null),{id:id(87),jobId:job,creationTime:day+'T12:00:00Z',status:'Failed'}]}
  }
  const detail = await loadVbmHistory(read,'jobs',7,now,day)
  assert.equal(detail.complete,true)
  assert.deepEqual(calls.sort(),['/v8/JobSessions','/v8/Jobs'])
  assert.deepEqual(detail.rows.slice(0,2).map(row=>[row.outcome,row.resultMessage,row.href]),[
    ['failed','Unable to connect to the proxy','/vbm/jobs/'+job+'/sessions?session='+id(81)],
    ['other','Waiting for a worker.','/vbm/jobs/'+job+'/sessions?session='+id(82)],
  ])
  assert.equal(detail.rows[2].resultMessage,'x'.repeat(1022)+'…')
  assert.ok(detail.rows.slice(3).every(row=>!Object.hasOwn(row,'resultMessage')))
  assert.deepEqual(detail.rows.at(-1),{id:'vbm:'+id(87),source:'vbm',name:'Exchange',outcome:'failed',recordType:'Backup',
    href:'/vbm/jobs/'+job+'/sessions?session='+id(87),startedAt:day+'T12:00:00.000Z'})
  const full = await loadVbmHistory(read,'jobs',7,now)
  assert.ok(full.rows.every(row=>!Object.hasOwn(row,'resultMessage')))
  assert.deepEqual([full.rows[0].jobId,full.rows[0].sessionId],[job,id(81)])
})

test('restore, scan, parent-only and untyped task rows cannot become backup task executions', async () => {
  const data = [
    session(1, {type: 'Replica', sessionType: 'ReplicaJob', sessionId: id(70)}),
    session(2, {type: 'Antivirus'}),
    session(3, {type: 'Backup', sessionType: 'RestoreVm'}),
    session(4, {type: 'Backup', sessionType: 'BackupCopyJobParent'}),
    session(5, {type: 'Backup', sessionType: null}),
    session(6),
  ]
  const result = await loadVbrHistory(async () => ({data, pagination: {skip: 0, count: 6, limit: 200, total: 6}}), 'objects', 7, now)
  assert.deepEqual(result.rows.map(r => r.id), ['vbr:' + id(1)])
  assert.equal(result.complete, false)
  assert.match(result.warnings.join(' '), /could not be classified/)
})

test('a linked job uses its own task collection and keeps tasks spanning a UTC day or older than the chart', async () => {
  const parent = id(300), point = id(400)
  const read = async path => {
    const url = new URL(path, 'https://unit.invalid')
    assert.equal(url.pathname, '/api/v1/sessions/' + parent + '/taskSessions')
    assert.equal(url.searchParams.has('createdAfterFilter'), false)
    return {data: [
      session(1,{sessionId:parent,type:'Backup',creationTime:'2026-01-01T00:01:00Z',restorePointId:point}),
      session(2,{sessionId:id(999),type:'Backup'}),
      session(3,{sessionId:parent,type:'Restore'}),
    ]}
  }
  const evidence = await loadVbrHistory(read,'objects',7,now,parent)
  assert.deepEqual(evidence.rows.map(row=>[row.sessionId,row.restorePointId]),[[parent,point]])
  assert.equal(evidence.complete,false)
  assert.match(evidence.warnings.join(' '),/different session/)
})

test('calendar-day drilldowns keep their exact UTC window after midnight and return sessions from either platform', async () => {
  const day = '2026-10-02'
  const runs = ['2026-10-01T23:59:59.999Z','2026-10-02T00:00:00Z','2026-10-02T23:59:59.999Z','2026-10-03T00:00:00Z']
  const vbr = await loadVbrHistory(async path => {
    const q = new URL(path,'https://unit.invalid').searchParams
    assert.equal(q.get('createdAfterFilter'),'2026-10-01T23:59:59.999Z')
    assert.equal(q.get('createdBeforeFilter'),'2026-10-03T00:00:00.000Z')
    return {data:runs.map((creationTime,i)=>session(i+1,{creationTime}))}
  },'jobs',7,now,undefined,day)
  const vbm = await loadVbmHistory(async path=>({results:path.startsWith('/v8/Jobs?') ? [] :
    runs.map((creationTime,i)=>({id:id(i+1),creationTime,status:'Succeeded',jobId:id(90)}))}), 'jobs',7,now,day)
  assert.deepEqual(vbr.rows.map(row=>row.id),[2,3].map(n=>'vbr:'+id(n)))
  assert.deepEqual(vbm.rows.map(row=>row.id),[2,3].map(n=>'vbm:'+id(n)))
  assert.equal(parseHistoryQuery(new URLSearchParams('day=2026-02-30')),null)
})

test('VBR month and day detail grids carry the observation across batches beyond 10,000 native records', async () => {
  const {loadHistoryDetailPage} = require('../lib/overview/load-history-detail-page.ts')
  const {collectHistoryDetailPages} = require('../lib/overview/history-detail-pages.ts')
  const nativeCount = 10307
  for (const day of [undefined, '2026-11-28']) {
    let batches = 0, progress = 0
    const signal = new AbortController().signal
    const result = await collectHistoryDetailPages(async (offset, asOf) => {
      assert.equal(asOf, offset ? now.toISOString() : undefined)
      batches++
      return loadHistoryDetailPage(async path => {
        const q = new URL(path, 'https://unit.invalid').searchParams
        assert.equal(q.get('createdBeforeFilter'), '2026-11-28T12:15:00.001Z')
        assert.equal(q.get('createdAfterFilter'), day ? '2026-11-27T23:59:59.999Z' : '2026-10-29T23:59:59.999Z')
        const skip = Number(q.get('skip')), count = Math.min(Number(q.get('limit')), nativeCount - skip)
        return {pagination:{skip,count,total:nativeCount}, data:Array.from({length:count}, (_,i) => session(skip+i, {
          creationTime:now.toISOString(), sessionType:(skip+i) % 3 ? 'BackupJob' : 'RestoreVm',
        }))}
      }, 'jobs', 30, now, offset, undefined, day)
    }, signal, part => { assert.equal(part.complete, false); progress++ })
    assert.ok(batches > 1)
    assert.equal(progress, batches - 1)
    assert.equal(result.complete, true)
    assert.equal(result.rows.length, nativeCount - Math.ceil(nativeCount / 3))
    assert.equal(new Set(result.rows.map(row=>row.id)).size, result.rows.length)
  }
})

test('detail continuation preserves earlier rows on drift and drops the result on loss of access', async () => {
  const {collectHistoryDetailPages} = require('../lib/overview/history-detail-pages.ts')
  const first = {available:true, complete:true, warnings:[], asOf:now.toISOString(),
    rows:[{id:'vbr:'+id(1)}], page:{ids:[id(1)],next:1,total:2}}
  const run = next => collectHistoryDetailPages(async offset => offset ? next() : first, new AbortController().signal, ()=>{})
  const drift = await run(() => ({...first,page:{ids:[id(1)],next:null,total:2}}))
  assert.equal(drift.complete, false)
  assert.equal(drift.rows.length, 1)
  assert.match(drift.warnings.join(' '), /partial/)
  const denied = Object.assign(new Error('Forbidden'), {status:403})
  await assert.rejects(run(() => {throw denied}), error => error === denied)
})

test('month job drilldowns use distinct native owner cursors, skip empty jobs and filter origin rows', async () => {
  const {loadHistoryDetailPage} = require('../lib/overview/load-history-detail-page.ts')
  const {collectHistoryDetailPages} = require('../lib/overview/history-detail-pages.ts')
  const owners = [id(10), id(20), id(30)]
  const eligibility = {available:true,complete:true,jobIds:new Set(owners)}
  const calls = []
  const result = await collectHistoryDetailPages(async (offset,stamp,index) => {
    calls.push([index,offset])
    assert.equal(stamp,index || offset ? now.toISOString() : undefined)
    return loadHistoryDetailPage(async path => {
      const q = new URL(path, 'https://unit.invalid').searchParams
      assert.equal(q.get('jobIdFilter'), owners[index])
      const skip = Number(q.get('skip')), total = [1002,0,4][index]
      const count = Math.min(total-skip,Number(q.get('limit')))
      return {pagination:{total,skip,count},data:Array.from({length:count}, (_,i) =>
        session(index*2000+skip+i,{jobId:skip+i===0 ? id(99) : owners[index]}))}
    },'jobs',30,now,offset,undefined,undefined,eligibility,index)
  },new AbortController().signal,()=>{},0)
  assert.deepEqual(calls,[[0,0],[0,800],[1,0],[2,0]])
  assert.equal(result.complete,true)
  assert.equal(result.rows.length,1004)
})

test('object detail preflight keeps its cursor and observation until parent evidence is ready', async () => {
  const {collectHistoryDetailPages} = require('../lib/overview/history-detail-pages.ts')
  const waiting = {rows:[],available:false,complete:false,warnings:[],asOf:now.toISOString(),
    page:{ids:[],next:0,preparing:true}}
  const log = []
  const result = await collectHistoryDetailPages(async (offset,asOf) => {
    log.push([offset,asOf])
    return log.length < 3 ? waiting : {...waiting, rows:[{id:'vbr:'+id(2)}], available:true,complete:true,
      page:{ids:[id(2)],next:null,total:1}}
  }, new AbortController().signal, ()=>assert.fail('A preflight should not publish placeholder rows'))
  assert.deepEqual(log, [[0,undefined],[0,now.toISOString()],[0,now.toISOString()]])
  assert.equal(result.complete,true)
  assert.equal(result.rows.length,1)
  const stopped = await collectHistoryDetailPages(async () => ({...waiting,warnings:['Parent evidence unavailable'],page:{ids:[],next:null}}),
    new AbortController().signal, ()=>{})
  assert.equal(stopped.available,false)
  assert.ok(stopped.warnings.includes('Parent evidence unavailable'))
  const controller = new AbortController()
  await assert.rejects(collectHistoryDetailPages(async () => {controller.abort();return waiting}, controller.signal, ()=>{}), {name:'AbortError'})
})

test('Pulse workload filters honor incoming scope, confirmed protection, empty organization, and human dates', () => {
  const {filterPulseWorkloads,relativeProtection,delayDuration,workloadsByPoint} = require('../lib/overview/directory.ts')
  const row = {id:id(1), key:'vbr/a', name:'Mail', type:'VM', platform:'vbr', category:'vbr-vms', subtype:'VMware',
    protected:true, jobs:[{id:id(500),name:'Nightly job'}], lastProtection:'2026-11-28T06:15:00Z', dueAt:'2026-11-28T09:15:00Z',
    pointIds:[id(900),id(901)], status:'overdue'}
  const copy = {...row,id:id(2),key:'vbr/b',protected:null,pointIds:[id(900)],status:'awaiting-first'}
  const site = {...row,id:id(3),key:'vbm/a',platform:'vbm',category:'vbm-Site',subtype:'',type:'Site',pointIds:[],status:'current'}
  const rows = [row,copy,site]
  const matches = query=>filterPulseWorkloads(rows,new URLSearchParams(query)).map(workload=>workload.key)
  assert.deepEqual(matches('source=vbr&category=vbr-vms&subtype=VMware&coverage=protected&q=nightly'),[row.key])
  assert.deepEqual(matches('category=vbm-Site&subtype='),[site.key])
  assert.deepEqual(matches('status=missed'),[row.key,copy.key])
  assert.deepEqual(matches('source=vbm&subtype=VMware'),[])
  assert.equal(relativeProtection(row.lastProtection,now.getTime(),'en'),'6 hours ago')
  assert.equal(delayDuration(3*3600000,'en'),'3 hours')
  const points = workloadsByPoint(rows)
  assert.equal(points.get(id(900)),null)
  assert.equal(points.get(id(901)).key,row.key)
})

test('trailing 24 hours clips both UTC day drilldowns to the saved observation on both platforms', async () => {
  const stamps=['2026-11-27T12:14:59.999Z','2026-11-27T12:15:00.000Z','2026-11-27T23:59:59.999Z',
    '2026-11-28T00:00:00.000Z','2026-11-28T12:15:00.000Z','2026-11-28T12:15:00.001Z']
  for (const day of [undefined,'2026-11-27','2026-11-28','2026-11-26']) {
    const expected = stamps.slice(1,5).filter(stamp=>!day||stamp.startsWith(day))
    const vbr = await loadVbrHistory(async()=>({data:stamps.map((creationTime,i)=>session(i+1,{creationTime}))}),'jobs',1,now,undefined,day)
    const vbm = await loadVbmHistory(async path=>({results:path.startsWith('/v8/Jobs?') ? [] :
      stamps.map((creationTime,i)=>({id:id(i+1),creationTime,status:'Succeeded'}))}),'jobs',1,now,day)
    for (const result of [vbr,vbm]) {
      assert.deepEqual(result.rows.map(row=>row.startedAt),expected)
      assert.equal(result.asOf,now.toISOString())
    }
  }
  assert.deepEqual(parseHistoryQuery(new URLSearchParams('days=1&asOf=2020-06-06T10:00:00.000Z')),
    {mode:'jobs',days:1,asOf:'2020-06-06T10:00:00.000Z'})
  assert.equal(parseHistoryQuery(new URLSearchParams('days=1&asOf=invalid')),null)
})

test('VBR only attributes sessions with workload evidence, and VB365 job names never imply workload types', async () => {
  const data=[session(1,{platformName:'VMware'}),session(2,{platformName:'WindowsPhysical'}),
    session(3,{sessionType:'FileServerSave'}),session(4,{name:'Backup of every VM',sessionType:'BackupCopyJob'}),
    session(5,{sessionType:'SqlLogBackup',platformName:'VMware'})]
  const jobs=await loadVbrHistory(async()=>({data}),'jobs',7,now)
  assert.deepEqual(jobs.rows.map(row=>row.category),['vbr-vms','vbr-computers','vbr-unstructured',undefined,'vbr-applications'])
  const objects=await loadVbrHistory(async()=>({data:[session(1,{type:'Backup',objectType:'VirtualMachine'})]}),'objects',7,now)
  assert.equal(objects.rows[0].category,'vbr-vms')
    const cloud=await loadVbrHistory(async()=>({data:[session(3,{type:'Backup',objectType:'ExternalPlatformValue6',platformType:'AWS'})]}),'objects',7,now)
    assert.equal(cloud.rows[0].category,'vbr-aws-efs')
    assert.equal(cloud.rows[0].recordType,'Amazon EFS')
  const vbm=await loadVbmHistory(async path=>({results:path.startsWith('/v8/Jobs?') ? [{id:id(1),name:'Only sites'}]:
    [{id:id(2),jobId:id(1),creationTime:now.toISOString(),status:'Succeeded'}]}),'jobs',7,now)
  assert.equal(vbm.rows[0].category,undefined)
})

test('a VBR page from a different offset cannot complete the reported total', async () => {
  const read = async path => {
    const first = new URL(path, 'https://example.invalid').searchParams.get('skip') === '0'
    return {data: [session(first ? 1 : 3)], pagination: {skip: first ? 0 : 2, count: 1, total: 2, limit: 1}}
  }
  const result = await loadVbrHistory(read, 'jobs', 7, now)
  assert.equal(result.complete, false)
  assert.deepEqual(result.rows.map(r => r.id), ['vbr:' + id(1)])
})

test('an interrupted page retains earlier VBR rows, expired authorization invalidates the result', async () => {
  const read = code => async path => {
    if (new URL(path, 'https://example.invalid').searchParams.get('skip') === '0') return {pagination: {total: 3}, data: [session(1), session(2)]}
    throw new TopologyRequestError('Read failed', code)
  }
  const partial = await loadVbrHistory(read(502), 'jobs', 7, now)
  assert.equal(partial.rows.length, 2)
  assert.equal(partial.available, true)
  assert.equal(partial.complete, false)
  assert.match(partial.warnings[0], /partial/)
  await assert.rejects(loadVbrHistory(read(401), 'jobs', 7, now), /Read failed/)
})

test('Microsoft 365 job names are optional enrichment and processedObjects never supplies task outcomes', async () => {
  const read = async path => {
    const url = new URL(path, 'https://example.invalid')
    if (url.pathname === '/v8/Jobs') return {results: [{id: id(1), name: 'Finance'}]}
    assert.equal(url.pathname, '/v8/JobSessions')
    assert.ok(url.searchParams.has('endTimeLowerBound'))
    return {results: [
      {id: id(2), jobId: id(1), status: 'Succeeded', statistics: {processedObjects: 25}, creationTime: '2026-11-27T16:00:00Z'},
      {id: id(3), jobId: id(9), jobType: 'Copy', status: 'Running', creationTime: '2026-11-27T17:00:00Z'},
      {id: id(4), creationTime: '2026-10-01T14:00:00Z'},
    ]}
  }
  const jobs = await loadVbmHistory(read, 'jobs', 7, now)
  assert.equal(jobs.complete, true)
  assert.equal(jobs.rows.length, 2)
  assert.equal(jobs.rows[0].name, 'Finance')
  assert.equal(jobs.rows[0].href, '/vbm/jobs/' + id(1) + '/sessions?session=' + id(2))
  assert.equal(jobs.rows[1].outcome, 'other')
  const tasks = await loadVbmHistory(() => assert.fail('Unsupported mode must not request job logs'), 'objects', 7, now)
  assert.equal(tasks.available, false)
  assert.equal(tasks.rows.length, 0)
  assert.match(tasks.warnings[0], /Individual object outcomes/)
})

test('Microsoft 365 preserves date filters on short pages, detects overlap, and excludes unknown job types', async () => {
  const row = (n, jobType = 'Backup') => ({id: id(n), jobId: id(7), status: 'Succeeded', jobType, creationTime: now.toISOString()})
  const read = overlap => async path => {
    const url = new URL(path, 'https://example.invalid')
    if (url.pathname === '/v8/Jobs') return {results: []}
    assert.equal(url.searchParams.get('endTimeLowerBound'), '2026-11-21T23:59:59.999Z')
    const offset = Number(url.searchParams.get('offset'))
    return {offset, totalCount: 4, results: offset ? [row(overlap ? 2 : 3, 'Copy'), row(4, 'Restore')] : [row(1), row(2)]}
  }
  const normal = await loadVbmHistory(read(false), 'jobs', 7, now)
  assert.deepEqual(normal.rows.map(r => r.id), [1, 2, 3].map(n => 'vbm:' + id(n)))
  assert.equal(normal.complete, false)
  assert.match(normal.warnings.join(' '), /unrecognized job type/)
  const overlap = await loadVbmHistory(read(true), 'jobs', 7, now)
  assert.deepEqual(overlap.rows.map(r => r.id), [1, 2].map(n => 'vbm:' + id(n)))
  assert.match(overlap.warnings.join(' '), /partial/)
})

test('coverage, identity and ordering distinguish partial from empty windows across sources', () => {
  const row = {name: 'Backup', outcome: 'success', href: null}
  const result = (source, startedAt, complete) => ({source, result: {available: true, complete, warnings: [], rows: [{...row, source, id: source + ':' + id(1), startedAt}]}})
  const both = mergeHistory([result('vbr', '2026-11-22T04:00:00.000Z', true), result('vbm', '2026-11-26T12:00:00.000Z', false)])
  assert.deepEqual(both.rows.map(r => r.source), ['vbm', 'vbr'])
  assert.deepEqual(both.sourceAvailability, {vbr: 'available', vbm: 'partial'})
  assert.equal(both.complete, false)
  assert.equal(mergeHistory([]).available, false)
  assert.deepEqual(parseHistoryQuery(new URLSearchParams('mode=objects&days=30')), {mode: 'objects', days: 30})
  assert.equal(parseHistoryQuery(new URLSearchParams('mode=jobs&days=-1')), null)
  assert.equal(parseHistoryQuery(new URLSearchParams('mode=all&days=7')), null)
})

test('history reuses complete toggled ranges within the principal and UTC day; Refresh bypasses the cache', async () => {
  let clock = Date.parse('2026-11-28T23:59:00Z')
  const cache = createHistoryCache(() => clock)
  const signal = new AbortController().signal
  let reads = 0
  function read(source = 'vbr', scope = 'first-principal', mode = 'jobs', days = 14, refresh = false) {
    return cache(source, scope, mode, days, async date => {
      assert.equal(date.getTime(), clock)
      reads++
      return {rows: [], warnings: [], available: true, complete: true}
    }, signal, refresh)
  }
  const first = await read()
  await read('vbr', 'first-principal', 'objects')
  await read('vbr', 'first-principal', 'jobs', 7)
  assert.equal(await read(), first)
  assert.equal(reads, 3)
  await read('vbm')
  await read('vbr', 'second-principal')
  assert.equal(reads, 5)
  assert.notEqual(await read('vbr', 'first-principal', 'jobs', 14, true), first)
  assert.equal(reads, 6)
  clock += 60_000
  await read()
  assert.equal(reads, 7, 'a UTC midnight in the TTL starts a separate window')
  clock += 3_600_001
  await read()
  assert.equal(reads, 8, 'complete history expires after the default hour')
})

test('partial history retains its warnings briefly, unavailable or errored reads retry, and cache size is bounded', async () => {
  let clock = now.getTime()
  const cache = createHistoryCache(() => clock, 2)
  const signal = new AbortController().signal
  const complete = {rows: [], warnings: [], available: true, complete: true}
  const partial = {...complete, complete: false, warnings: ['partial history']}
  const unavailable = {...partial, available: false, warnings: ['source unavailable']}
  let reads = 0
  const read = (scope, value) => cache('vbr', scope, 'jobs', 7, async () => {
    reads++
    if (value instanceof Error) throw value
    return value
  }, signal, false)
  assert.equal(await read('one', partial), partial)
  assert.equal(await read('one', complete), partial)
  clock += 15_001
  assert.equal(await read('one', unavailable), unavailable)
  await assert.rejects(read('one', new Error('access denied')), /access denied/)
  assert.equal(await read('one', complete), complete)
  assert.equal(reads, 4)
  await read('two', complete)
  await read('three', complete)
  await read('one', complete)
  assert.equal(reads, 7)
})
