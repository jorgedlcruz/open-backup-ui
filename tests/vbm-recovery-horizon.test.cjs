// Open Backup UI v1.5.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: {module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2020, esModuleInterop:true},
}).outputText, filename)

const {loadVbmRecoveryHorizon} = require('../lib/overview/vbm-recovery-horizon.ts')
const {loadDetail} = require('../lib/vbm-protected/load.ts')
const {VbmRequestError} = require('../lib/vbm-dashboard/load.ts')
const org = '23232323-4545-4343-8787-232323232323'
const through = '2026-11-15T23:59:59.999Z'
const object = {id:'high/&?case', organizationId:org, displayName:'Same name'}
const point = (id, backupTime, fields = {}) => ({id, backupTime, organizationId:org, isDeleted:false, ...fields})
const results = rows => ({results:rows})
const run = (pointRead, objects = {ProtectedUsers:[object]}) => loadVbmRecoveryHorizon(path => {
  const url = new URL(path, 'https://source.test')
  if (url.pathname === '/v8/RestorePoints') return pointRead(url.searchParams)
  const group = objects[url.pathname.split('/').pop()]
  if (group instanceof Error) throw group
  return results(group || [])
}, through)

test('each Microsoft 365 object type uses its own ID, tenant and inclusive date cutoff; exact point links preserve opaque IDs', async () => {
  const types = ['User','Group','Site','Team']
  const tables = Object.fromEntries(types.map(type=>['Protected'+type+'s', [{...object, id: type==='Team' ? org : object.id}]]))
  const requested = []
  const report = await run(query=>{
    assert.equal(query.get('organizationId'),org)
    assert.equal(query.get('orderAsc'),'false')
    assert.equal(query.get('to'),'2026-11-16T00:00:00.000Z')
    const type=types.find(type=>query.get(type.toLowerCase()+'Id')===(type==='Team' ? org : object.id))
    assert.ok(type)
    requested.push(type)
    return results([
      point('too new', '2026-11-16T00:00:00.000Z'),
      point(type+' &/#', through, {repositoryId:'repo-a'}),
      point('older', '2026-11-03T12:00:00Z'),
    ])
  },tables)
  assert.deepEqual(requested.sort(),types.slice().sort())
  assert.equal(report.complete,true)
  for(const row of report.rows) {
    assert.equal(row.status,'found')
    const url=new URL(row.point.href,'https://app.test')
    assert.equal(url.pathname,'/vbm/protected-items/restore-points')
    assert.equal(url.searchParams.get('id'),row.category==='vbm-Team' ? org : object.id)
    assert.equal(url.searchParams.get('at'),through)
    assert.equal(url.searchParams.get('point'),row.point.id)
    assert.equal(url.searchParams.get('repositoryId'),'repo-a')
  }
})

test('deleted-only pages are followed, and a capped or unreadable page is never reported as empty',async()=>{
  const offsets=[]
  const report=await run(query=>{
    const offset=Number(query.get('offset'));offsets.push(offset)
    if(offset===0)return {results:[point('deleted',through,{isDeleted:true})],limit:1,_links:{next:{href:'untrusted'}}}
    return results([point('retained','2026-11-10T13:00:00Z')])
  })
  assert.deepEqual(offsets,[0,1]);assert.equal(report.rows[0].point.id,'retained')
  for(const respond of [
    () => {throw new VbmRequestError('Denied',403)},
    () => ({results:[],totalCount:2}),
    () => ({results:[point('conflicting count',through)],totalCount:0}),
    () => results([point('invalid','bad time')]),
    () => results([point('ambiguous',through,{isDeleted:null}),point('older','2026-11-01T12:00:00Z')]),
    () => results([point('other org',through,{organizationId:'99999999-4545-4343-8787-232323232323'})]),
  ]) {
    const result=await run(respond)
    assert.equal(result.rows[0].status,'unknown');assert.equal(result.complete,false)
  }
  assert.equal((await run(()=>results([]))).rows[0].status,'none')
  assert.equal((await run(()=>results([]),{ProtectedTeams:new VbmRequestError('Denied',403)})).complete,false)
})

test('point detail reconfirms a historical match outside the ordinary inventory cap and never probes another tenant',async()=>{
  const exact=point('historical',through)
  const focus={pointId:exact.id,at:Date.parse(through),organizationId:org}
  let narrowed=0
  const reader=path=>{
    const u=new URL(path,'https://source.test')
    if(u.pathname.startsWith('/v8/ProtectedUsers/'))return object
    if(u.pathname==='/v8/RestorePoints') {
      assert.equal(u.searchParams.get('userId'),object.id)
      assert.equal(u.searchParams.get('organizationId'),org)
      if(u.searchParams.has('from')){narrowed++;return results([exact])}
      return {results:[],totalCount:10}
    }
    return results([])
  }
  assert.equal((await loadDetail(reader,'local','User',object.id,new Date(),focus)).focusedPoint.id,exact.id)
  assert.equal((await loadDetail(reader,'local','User',object.id,new Date(),{...focus, organizationId:'wrong'})).focusedPoint,null)
  assert.equal(narrowed,1)
})
