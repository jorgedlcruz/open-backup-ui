// Open Backup UI v1.4.0
const fs = require('node:fs'), ts = require('typescript')
const { test } = require('node:test'), assert = require('node:assert/strict')
require.extensions['.ts'] = (module,filename) => module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), {
  compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true},
}).outputText,filename)
const { loadVbmRecoveryEvidence: loadEvidence } = require('../lib/overview/vbm-recovery-evidence.ts')
const { VbmRequestError } = require('../lib/vbm-dashboard/load.ts')
const { selectRecoveryEvidence, readHistoryWarning, restoreHistoryWarning, vbmSessionHistoryWarning } = require('../lib/overview/recovery-evidence.ts')
const { readPulseFilters } = require('../lib/overview/pulse-filters.ts')
const scope = 'a'.repeat(64), now = new Date('2026-11-30T12:00:00Z')
const sid = '00c70b2c-b314-41c2-9970-e48b6cd2ff7f'
const session = {id:sid, type:'Veod', creationTime:'2026-11-20T11:00:00Z', endTime:null}
const event = {id:'entry-1', type:'Restore', status:'Success', itemName:'Report.png', itemType:'File',
  source:'/personal/demo/reports/Report.png', target:'Recovered', endTime:'2026-11-30T11:00:00Z'}
const receipt = {id:'read-1', action:'Item preview opened', timestamp:'2026-11-30T10:00:00Z',
  workload:'OneDrive', itemId:'native-item-id', objectName:'Owner', parentName:'Documents'}
const empty = async () => ({events:[],availability:'available'})
const emptyAudit = async () => ({entries:[],availability:'available'})
const loadVbmRecoveryEvidence = (read,days,scope,now,activity,audit = emptyAudit,budget) => loadEvidence(read,days,scope,now,activity,audit,budget)
const response = results => ({results,totalCount:results.length})
const page = (path,rows) => {
  const params = new URL(path,'https://fixture').searchParams
  const offset = Number(params.get('offset')), limit = Number(params.get('limit'))
  assert(limit > 0 && limit <= 200)
  return {results:rows.slice(offset,offset+limit),totalCount:rows.length,offset,limit}
}
const items = data => data.rows.filter(row => row.kind === 'item-restored')
const sessions = data => data.rows.filter(row => row.kind === 'recovery-session')

test('the working Explorer year-9999 sentinel never triggers a completion statistics request', async () => {
  let stats = 0
  const read = async path => {
    if (path.includes('/Events?')) return response([event])
    if (path.endsWith('/Statistics')) {stats++; throw Error('Session still running')}
    return response([{...session,state:'Working',endTime:'9999-12-31T23:59:59Z'}])
  }
  const data = await loadVbmRecoveryEvidence(read,1,scope,now,empty)
  assert.equal(data.complete,true); assert.equal(stats,0)
  assert.deepEqual(data.rows.map(r=>r.name),[event.itemName])
})

test('in-window native session identities retain working, browse-only and failed sessions with their reported times', async () => {
  const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0')
  const indexed = [
    {...session,id:id(1),type:'Vex',scopeName:'Mailbox explorer',state:'Working',result:'Success',creationTime:'2026-11-30T11:00:00Z',endTime:'9999-12-31T23:59:59Z'},
    {...session,id:id(2),type:'Vet',name:'Browse only',state:'Stopped',result:'Success',endTime:'2026-11-30T10:00:00Z'},
    {...session,id:id(3),type:'Vesp',name:'Site recovery',state:'Stopped',result:'Failed',endTime:'2026-11-29T12:00:00Z'},
    {...session,id:id(4),state:'Stopped',endTime:'2026-11-29T11:59:59.999Z'},
    {...session,id:id(5),state:'Working',creationTime:'2026-11-30T12:00:00.001Z'},
    {...session,id:id(6),state:'Working'},
  ]
  const read = async path => {
    if (path.startsWith('/v8/RestoreSessions?')) return response(indexed)
    if (path.includes('/Events?')) return response([])
    if (path.endsWith('/Statistics')) return {restoredItemsCount:0}
    throw Error('Unexpected request')
  }
  const data = await loadVbmRecoveryEvidence(read,1,scope,now,empty)
  assert.equal(data.complete,true)
  assert.deepEqual(data.rows.map(r=>[r.id,r.name,r.status,r.workload,r.timeBasis,r.at,r.href]),[
    ['recovery:'+id(1),'Mailbox explorer','Working','Exchange','session-start','2026-11-30T11:00:00.000Z','/vbm/recovery-center/'+id(1)],
    ['recovery:'+id(2),'Browse only','Success','Teams','session-end','2026-11-30T10:00:00.000Z','/vbm/recovery-center/'+id(2)],
    ['recovery:'+id(3),'Site recovery','Failed','SharePoint','session-end','2026-11-29T12:00:00.000Z','/vbm/recovery-center/'+id(3)],
  ])
  assert(data.rows.every(r=>r.kind==='recovery-session' && r.reportedRestoredCount===undefined))
})

test('an unreadable index entry leaves other dated native sessions visible and marks coverage partial', async () => {
  const valid = {...session,id:sid.toUpperCase(),state:'Stopped',endTime:'2026-11-30T10:00:00Z'}
  const data = await loadVbmRecoveryEvidence(async path=>{
    if (path.includes('/Events?')) return response([])
    if (path.endsWith('/Statistics')) return {restoredItemsCount:0}
    return response([{id:'malformed'},valid])
  },1,scope,now,empty)
  assert.deepEqual(data.rows.map(row=>[row.id,row.sessionId]),[['recovery:'+sid,sid.toUpperCase()]])
  assert(data.warnings.includes(vbmSessionHistoryWarning))
})

test('the session and event readers follow bare native array pages using Recovery Center page sizes', async () => {
  const archived = Array.from({length:200},(_,i)=>({...session,id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),
    state:'Stopped',endTime:'2026-11-20T11:01:00Z'}))
  const current = {...session,state:'Stopped',endTime:'2026-11-30T11:05:00Z'}
  const events = Array.from({length:200},(_,i)=>({...event,id:'saved-'+i,type:'Save'}))
  const offsets = {index:[],events:[]}
  const data = await loadVbmRecoveryEvidence(async path=>{
    if (path.endsWith('/Statistics')) return {restoredItemsCount:1}
    const isIndex = path.startsWith('/v8/RestoreSessions?')
    const {results,offset} = page(path,isIndex ? [current,...archived] : [...events,event])
    offsets[isIndex ? 'index' : 'events'].push(offset)
    return results
  },1,scope,now,empty)
  assert.deepEqual(offsets,{index:[0,200],events:[0,200]})
  assert.equal(data.complete,true)
  assert.deepEqual(data.rows.map(r=>r.id),['recovery:'+sid,'restore:'+sid+':entry-1'])
})

test('a source rejecting ordered lists uses Recovery Center paging and retains only confirmed coverage gaps', async () => {
  let failSecondPage = false
  const current = {...session,state:'Stopped',endTime:'2026-11-30T11:05:00Z'}
  const old = {...session,id:'00000000-0000-4000-8000-000000000001',state:'Stopped',endTime:'2026-11-20T11:01:00Z'}
  const offsets = [], orders = []
  const read = async path => {
    const url = new URL(path,'https://fixture')
    if (url.pathname.endsWith('/Events')) return [event]
    if (url.pathname.endsWith('/Statistics')) return {restoredItemsCount:1}
    const order = url.searchParams.get('orderBy')
    if (order) { orders.push(order); throw new VbmRequestError('Ordering unavailable',400) }
    assert.deepEqual([...url.searchParams.keys()],['offset','limit'])
    const offset = Number(url.searchParams.get('offset'))
    offsets.push(offset)
    if (offset === 1 && failSecondPage) throw new VbmRequestError('Unable to read next page',502)
    return {results:[current,old].slice(offset,offset+1),offset,limit:1,totalCount:2}
  }
  const checked = await loadVbmRecoveryEvidence(read,1,scope,now,empty)
  assert.deepEqual(offsets,[0,1]); assert.deepEqual(orders,['CreationTime'])
  assert.deepEqual(checked.rows.map(row=>row.id),['recovery:'+sid,'restore:'+sid+':entry-1'])
  assert.equal(checked.complete,true); assert.deepEqual(checked.warnings,[])
  failSecondPage = true
  const partial = await loadVbmRecoveryEvidence(read,1,scope,now,empty)
  assert.deepEqual(orders,['CreationTime','CreationTime','EndTime'])
  assert.deepEqual(partial.rows,checked.rows)
  assert.equal(partial.complete,false); assert(partial.warnings.includes(vbmSessionHistoryWarning))
})

test('completed native sessions use named item statistics and merge a matching native event once', async () => {
  const finished = {...session,state:'Stopped',endTime:'2026-11-30T11:05:00Z'}
  const read = async path => {
    if (path.includes('/Events?')) return response([event])
    if (path.endsWith('/Statistics')) return {restoredItemsCount:2,items:[
      {name:'Drive',status:'Success',childItems:[
        {id:'matched',name:event.itemName,path:event.source,status:'Success'},
        {id:'second',name:'Plan.docx',path:'Documents/Plan.docx',status:'Success',itemType:'File'},
        {id:'skipped',name:'Skipped.docx',status:'Skipped'}]},
      {id:'bulk',name:'Mailbox',status:'Success',itemRestoreDetailsType:'BulkMailbox'}]}
    return response([finished])
  }
  const data = await loadVbmRecoveryEvidence(read,1,scope,now,empty)
  assert.equal(data.complete,true)
  const restored = items(data)
  assert.deepEqual(restored.map(r=>r.name),['Plan.docx','Report.png'])
  assert.equal(sessions(data).length,1); assert.equal(sessions(data)[0].reportedRestoredCount,2)
  assert.equal(restored[0].timeBasis,'session-end')
  assert.equal(restored[0].at,new Date(finished.endTime).toISOString())
  assert.equal(restored[0].itemType,'File')
  assert.equal(restored[0].reportedPath,'Documents/Plan.docx')
  assert.equal(restored[0].location,undefined)
  assert.equal(restored[1].at,new Date(event.endTime).toISOString())
  assert.equal(restored[1].destination,'Recovered')
})

test('accepted child restore missing from the index must pass native session and log reads', async () => {
  const childId = 'fcfb83d4-2025-4db0-ad81-fae9c74099f3'
  const child = {...session,id:childId,state:'Stopped',endTime:'2026-11-30T11:05:00Z'}
  const audit = async (_,id) => ({availability:'available',entries:id === sid ? [
    {browseSessionId:sid,status:'accepted',sessionId:childId,workload:'OneDrive',selection:[{name:'Requested only'}]},
    {browseSessionId:sid,status:'unknown',selection:[{name:'Unknown receipt'}]}] : []})
  let detailReads = 0, deny = false
  const read = async path => {
    if (path.startsWith('/v8/RestoreSessions?')) return response([session])
    if (path === '/v8/RestoreSessions/'+childId) {detailReads++; return child}
    if (path.includes('/Events?')) {
      if (path.includes(childId) && deny) throw new VbmRequestError('Denied',403)
      return response(path.includes(childId) ? [event] : [])
    }
    if (path.endsWith('/Statistics')) return {restoredItemsCount:1}
    throw Error('Unexpected request')
  }
  const result = await loadVbmRecoveryEvidence(read,7,scope,now,empty,audit)
  assert.equal(result.complete,true)
  const operation = '/vbm/recovery-center/'+sid+'#operations'
  assert.deepEqual(items(result).map(r=>[r.name,r.href]),[['Report.png',operation]])
  assert.deepEqual(sessions(result).map(r=>[r.id,r.href,r.sessionType]),[['recovery:'+childId,operation,'Item restore']])
  deny = true
  const denied = await loadVbmRecoveryEvidence(read,7,scope,now,empty,audit)
  assert.deepEqual(denied.rows.map(r=>r.id),['recovery:'+childId]); assert.equal(denied.complete,false)
  assert.equal(detailReads,2)
})

test('aggregate counts and ambiguous matches give a partial subtotal without manufacturing restores', async () => {
  const read = async path => {
    if (path.includes('/Events?')) return response([event])
    if (path.endsWith('/Statistics')) return {restoredItemsCount:3,items:[
      {id:'either',name:event.itemName,status:'Success'},{id:'other',name:event.itemName,status:'Success'}]}
    return response([{...session,state:'Stopped',endTime:'2026-11-30T11:05:00Z'}])
  }
  const result = await loadVbmRecoveryEvidence(read,7,scope,now,empty)
  assert.deepEqual(items(result).map(r=>r.id),['restore:'+sid+':entry-1'])
  assert(result.warnings.includes(restoreHistoryWarning))
})

test('an Exchange session can be filtered by a single reported mailbox owner type', async () => {
  async function load(events) {
    return loadVbmRecoveryEvidence(async path=>{
      if (path.includes('/Events?')) return response(events)
      if (path.endsWith('/Statistics')) return {restoredItemsCount:events.length}
      return response([{...session,type:'Vex',state:'Stopped',endTime:'2026-11-30T11:05:00Z'}])
    },7,scope,now,empty)
  }
  const user = {...event,userId:'native-user'}
  const group = {...event,id:'group-entry',groupId:'native-group'}
  assert.equal(sessions(await load([user]))[0].category,'vbm-User')
  assert.equal(sessions(await load([group]))[0].category,'vbm-Group')
  assert.equal(sessions(await load([user,group]))[0].category,undefined)
})

test('native sessions appear with or without item evidence, while an aggregate requires a successful Restore or a confirmed child', async () => {
  const childId = 'fcfb83d4-2025-4db0-ad81-fae9c74099f3'
  const child = {...session,id:childId,state:'Stopped',name:'Cloud recovery',result:'Warning',endTime:'2026-11-30T11:05:00Z'}
  async function check(type,total,accepted,childListed=true,status='Success') {
    const audit = async (_,id) => ({availability:'available',entries:accepted && id === sid ? [
      {workload:'OneDrive',sessionId:childId,browseSessionId:sid,status:'accepted',selection:[{name:'Original cart label'}]}] : []})
    const read = async path => {
      if (path.includes('?orderBy=')) return response(childListed ? [child,session] : [session])
      if (path.includes('/Events?')) return response(path.includes(childId) && type ? [{type,status}] : [])
      if (path.endsWith('/Statistics')) return {restoredItemsCount:total}
      if (path.endsWith(childId)) return child
      throw Error('Unexpected request')
    }
    return (await loadVbmRecoveryEvidence(read,7,scope,now,empty,audit)).rows
  }
  for (const rows of [await check('Restore',4,false),await check(null,4,true),await check(null,4,true,false)]) {
    assert.equal(rows.length,1)
    const [row] = rows
    assert.deepEqual([row.kind,row.name,row.status,row.workload,row.timeBasis,row.reportedRestoredCount],
      ['recovery-session','Cloud recovery','Warning','OneDrive','session-end',4])
    assert.equal(row.href,'/vbm/recovery-center/'+(row.sessionType === 'Item restore' ? sid+'#operations' : childId))
  }
  for (const rows of [...await Promise.all(['Save','Export','View','Send'].map(type=>check(type,4,true))),
    await check(null,4,false),await check('Restore',0,true),await check('Restore',4,false,true,'Failed')]) {
    assert.deepEqual(rows.map(row=>[row.kind,row.sessionId,row.reportedRestoredCount]),[['recovery-session',childId,undefined]])
  }
})

test('a completed save-only session cannot turn an unrelated named statistics leaf into a restore', async () => {
  const read = async path => {
    if (path.includes('/Events?')) return response([{id:'export',type:'Save',status:'Success'}])
    if (path.endsWith('/Statistics')) return {restoredItemsCount:1,items:[{name:'Exported.docx',status:'Success'}]}
    return response([{...session,state:'Stopped',endTime:'2026-11-30T11:05:00Z'}])
  }
  const result = await loadVbmRecoveryEvidence(read,7,scope,now,empty)
  assert.deepEqual(result.rows.map(r=>[r.kind,r.reportedRestoredCount]),[['recovery-session',undefined]])
})

test('a deadline preserves completed evidence and stops further HTTP and local reads', async () => {
  const controller = new AbortController()
  const indexedSessions = Array.from({length:235},(_,i)=>({...session,id:'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),
    state:'Stopped',endTime:'2026-11-30T11:05:00Z'}))
  let sourceReads = 0, localReads = 0
  const read = async path => {
    sourceReads++
    if (path.startsWith('/v8/RestoreSessions?')) return page(path,indexedSessions)
    if (path.includes('/Events?')) {controller.abort(); return response([event])}
    throw Error('Unexpected request after deadline')
  }
  const activity = async () => {localReads++; return empty()}
  const audit = async () => {localReads++; return emptyAudit()}
  const data = await loadVbmRecoveryEvidence(read,7,scope,now,activity,audit,controller.signal)
  assert.deepEqual(sessions(data).map(r=>r.sessionId),indexedSessions.map(s=>s.id))
  assert.equal(items(data).length,1)
  assert.deepEqual(new Set(data.warnings),new Set([restoreHistoryWarning,readHistoryWarning]))
  assert.equal(sourceReads,3); assert.equal(localReads,0)
})

test('a stalled event response cannot hold the checked session index beyond the detail deadline', {timeout:2000}, async () => {
  const controller = new AbortController()
  const working = {...session,state:'Working',creationTime:now.toISOString()}
  const read = async path => {
    if (path.startsWith('/v8/RestoreSessions?')) return response([working])
    if (path.includes('/Events?')) {
      setImmediate(()=>controller.abort())
      return new Promise(()=>{})
    }
    throw Error('Unexpected request')
  }
  const data = await loadVbmRecoveryEvidence(read,1,scope,now,empty,emptyAudit,controller.signal)
  assert.deepEqual(data.rows.map(r=>[r.kind,r.status,r.sessionId]),[['recovery-session','Working',sid]])
  assert.deepEqual(new Set(data.warnings),new Set([restoreHistoryWarning,readHistoryWarning]))
})

test('a detail request that loses authentication rejects the whole response', async () => {
  await assert.rejects(loadVbmRecoveryEvidence(async path=>{
    if (path.includes('/Events?')) throw new VbmRequestError('Session expired',401)
    return response([{...session,state:'Working',creationTime:now.toISOString()}])
  },1,scope,now,empty),error=>error.status===401)
})

test('long-running completed restores can be recovered from the end-sorted index beyond the creation index cap', async () => {
  const old = Array.from({length:1001},(_,i)=>({...session,id:'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'),
    creationTime:'2026-11-01T00:00:00Z',endTime:'2026-11-01T00:01:00Z'}))
  const read = async path => {
    const url = new URL(path,'https://fixture')
    if (url.searchParams.get('orderBy') === 'EndTime') {
      assert.equal(url.searchParams.get('endTimeFrom'),'2026-11-29T11:59:59.999Z')
      return response([{...session,state:'Stopped',endTime:'2026-11-30T11:01:00Z'}])
    }
    if (url.pathname.endsWith('/Events')) return response([event])
    if (url.pathname.endsWith('/Statistics')) return {restoredItemsCount:1}
    const n = Number(url.searchParams.get('offset')), limit = Number(url.searchParams.get('limit'))
    return {results:old.slice(n,n+limit),totalCount:old.length,offset:n,limit}
  }
  const data = await loadVbmRecoveryEvidence(read,1,scope,now,empty)
  assert.deepEqual(data.rows.map(r=>r.id),['recovery:'+sid,'restore:'+sid+':entry-1'])
  assert.deepEqual(new Set(data.warnings),new Set([restoreHistoryWarning,readHistoryWarning,vbmSessionHistoryWarning]))
})

test('access records respect local retention and native export activity cannot become a restored item', async () => {
  const read = async path => {
    if (path.includes('/Events?')) return response([{...event,type:'Save'}])
    if (path.endsWith('/Statistics')) return {restoredItemsCount:0,items:[{name:event.itemName,status:'Success'}]}
    return response([{...session,state:'Stopped',endTime:'2026-11-30T11:05:00Z'}])
  }
  const activity = async () => ({availability:'available',events:[receipt,
    {...receipt,id:'expired',timestamp:'2026-11-28T11:00:00Z'}]})
  const data = await loadVbmRecoveryEvidence(read,7,scope,now,activity)
  assert.equal(data.complete,true)
  assert.deepEqual(data.rows.map(r=>[r.kind,r.location]),[['recovery-session',undefined],['preview','Owner / Documents']])
})

test('a child with only current aggregate statistics can use an authorized, previously observed native item result', async () => {
  const parentId = 'fcfb83d4-2025-4db0-ad81-fae9c74099f3'
  const audit = async () => ({availability:'available',entries:[{status:'accepted',sessionId:sid,browseSessionId:parentId,
    workload:'OneDrive',selection:[{id:'1',name:'Unconfirmed cart label'}],outcome:{counts:{total:1,restored:1},
      items:[{origin:'statistics',id:'1',name:'Restored.docx',result:'Success',path:'Documents/Restored.docx',warnings:[]}]}}]})
  let denied = false
  const read = async path => {
    if (path.includes('/Events?')) return response([])
    if (path.endsWith('/Statistics')) {
      if (denied) throw new VbmRequestError('Denied',403)
      return {restoredItemsCount:1}
    }
    return response([{...session,state:'Stopped',endTime:'2026-11-30T11:05:00Z'}])
  }
  const data = await loadVbmRecoveryEvidence(read,7,scope,now,empty,audit)
  assert.equal(data.complete,true)
  assert.deepEqual(items(data).map(r=>[r.name,r.timeBasis]),[['Restored.docx','session-end']])
  assert.equal(items(data)[0].href,'/vbm/recovery-center/'+parentId+'#operations')
  denied = true
  const blocked = await loadVbmRecoveryEvidence(read,7,scope,now,empty,audit)
  assert.equal(blocked.complete,false); assert.deepEqual(blocked.rows.map(row=>row.id),['recovery:'+sid])
})

test('only explicit successful item restores count, retaining separate access receipts and dated session links', async () => {
  const events = [event, {...event,id:'entry-2',source:'/second/Report.png'}, {...event,id:'saved',type:'Save'},
    {...event,id:'skipped',status:'Skipped'}, {...event,id:'failed',status:'Failed'}, {...event,id:'warning',status:'Warning'},
    {...event,id:'old',endTime:'2026-11-27T00:00:00Z'}, {...event,id:'future',endTime:'2026-12-01T00:00:00Z'}]
  const read = async path => response(path.includes('/Events?') ? events : [session])
  const activity = async (actualScope,sessionId) => {
    assert.equal(actualScope,scope); assert.equal(sessionId,sid)
    return {availability:'available',events:[receipt,{...receipt,id:'read-2',action:'Original download opened'},
      {...receipt,id:'read-3',action:'Folder contents loaded'}, {...receipt,id:'stale',timestamp:'2026-11-29T11:59:59Z'}]}
  }
  const data = await loadVbmRecoveryEvidence(read,1,scope,now,activity)
  assert.equal(data.complete,true)
  assert.deepEqual(data.rows.map(r=>r.kind).sort(),['download','item-restored','item-restored','preview'])
  const restored = data.rows.filter(r=>r.kind==='item-restored')
  assert.deepEqual([...new Set(restored.map(r=>r.name))],['Report.png'])
  assert.equal(new Set(restored.map(r=>r.location)).size,2)
  assert(restored.every(r=>r.destination==='Recovered' && r.itemType==='File' && r.category==='vbm-User'))
  assert(data.rows.every(r=>r.href==='/vbm/recovery-center/'+sid+'#log' && r.source==='vbm'))
  assert(data.rows.filter(r=>r.kind!=='item-restored').every(r=>r.name==='native-item-id'))
})

test('follows event pages, preserves gaps and does not substitute session time for undated items', async () => {
  let calls = 0
  const read = async path => {
    if (!path.includes('/Events?')) return response([session])
    calls++
    const n = Number(new URL(path,'https://fixture').searchParams.get('offset'))
    const rows = [{...event,id:'save',type:'Save'},event,{...event,id:'undated',endTime:null}]
    return {results:rows.slice(n,n+1),offset:n,limit:1,totalCount:rows.length}
  }
  const data = await loadVbmRecoveryEvidence(read,7,scope,now,empty)
  assert.equal(calls,3); assert.equal(data.complete,false)
  assert.deepEqual(data.rows.map(r=>r.id),['restore:'+sid+':entry-1'])
  assert(data.warnings.some(message=>message.includes('item events')))
})

test('authorization failures cannot reveal local read receipts', async () => {
  let activityReads = 0
  const denied = () => {throw new VbmRequestError('Denied',403)}
  const activity = async () => {activityReads++; return {events:[receipt],availability:'available'}}
  await assert.rejects(loadVbmRecoveryEvidence(denied,30,scope,now,activity),err=>err.status===403)
  const data = await loadVbmRecoveryEvidence(async path=>path.includes('/Events?') ? denied() : response([session]),30,scope,now,activity)
  assert.equal(activityReads,0); assert.equal(data.complete,false)
  assert.deepEqual(data.rows.map(row=>[row.kind,row.id]),[['recovery-session','recovery:'+sid]])
  assert(!data.warnings.includes(vbmSessionHistoryWarning))
})

test('retains newest named events inside bounded results and surfaces a partial result', async () => {
  const events = Array.from({length:204},(_,i)=>({...event,id:'r'+i,endTime:new Date(now.getTime() - i*1000).toISOString()})).reverse()
  const data = await loadVbmRecoveryEvidence(async path=>page(path,path.includes('/Events?') ? events : [session]),7,scope,now,empty)
  assert.equal(data.rows.length,200); assert.equal(data.complete,false)
  assert.equal(data.rows[0].at,now.toISOString())
  assert.equal(data.rows.at(-1).id,'restore:'+sid+':r199')
})

test('top-level platform and workload filters govern recovery results, read receipts, and uncertain counts', () => {
  const rows = [
    {id:'vm', source:'vbr', kind:'vm-verified', category:'vbr-vms'},
    {id:'site', source:'vbm', kind:'item-restored', category:'vbm-Site'},
    {id:'mail', source:'vbm', kind:'item-restored', workload:'Exchange'},
    {id:'preview', source:'vbm', kind:'preview', workload:'Exchange'},
    {id:'download', source:'vbm', kind:'download', category:'vbm-User'},
  ]
  function selected(query, view = 'results', warnings = []) {
    const filters = readPulseFilters(new URLSearchParams(query), ['vbm','vbr'])
    const result = selectRecoveryEvidence({rows, complete:!warnings.length, warnings}, view, filters)
    return {ids:result.rows.map(row => row.id), warnings:result.warnings}
  }
  assert.deepEqual(selected('source=vbr'),{ids:['vm'],warnings:[]})
  assert.deepEqual(selected('category=vbr-computers'),{ids:[],warnings:[]})
  assert.deepEqual(selected('source=vbm&category=vbm-Site'),{ids:['site'],warnings:[]})
  assert.deepEqual(selected('source=vbm&category=vbm-User'),{ids:[],warnings:['Workload type unavailable']})
  assert.deepEqual(selected('category=vbm-User,vbm-Group'),{ids:['mail'],warnings:[]})
  assert.deepEqual(selected('source=vbm','preview',[restoreHistoryWarning]),{ids:['preview'],warnings:[]})
  assert.deepEqual(selected('category=vbm-User','download',[readHistoryWarning]),{ids:['download'],warnings:[readHistoryWarning]})
})
