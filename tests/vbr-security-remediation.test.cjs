// Open Backup UI v1.4.0
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true},
}).outputText,filename)

const {reviewConfigBackup, prepareConfigBackup, confirmsConfigBackup, remediationAction, configBackupPath} = require('../lib/security-compliance/config-backup')
const {TopologyRequestError} = require('../lib/topology/load')
const id = n => 'abababcd-1111-4111-8111-' + String(n).padStart(12, '0')
const nil = '00000000-0000-0000-0000-000000000000'
const rev = '1.3-rev0'
const base = {id:id(1), sourceKey:'a'.repeat(64), expectedStatus:'Violation', confirmed:true}
const keyRows = [{id:id(4), hint:'Recovery key', privateField:'never expose'}, {id:id(5), hint:''}, {id:nil,hint:'Empty ID'}]
const configuration = () => ({
  isEnabled:false, backupRepositoryId:id(2), restorePointsToKeep:21,
  schedule:{isEnabled:false, daily:{isEnabled:true,localTime:'02:40:00',dailyKind:'Everyday',days:[]},
    monthly:{isEnabled:false,localTime:'08:00:00',dayOfWeek:'Friday',dayNumberInMonth:'First',months:['January'],isLastDayOfMonth:false}},
  notifications:{SNMPEnabled:false, SMTPSettings:{notificationType:'UseGlobalNotificationSettings',futureOption:true}},
  encryption:{isEnabled:false,passwordId:id(4),providerOption:'keep'},
  lastSuccessfulBackup:{lastSuccessfulTime:'2026-11-30T02:40:09Z',sessionId:id(3)}, futureField:{enabled:true},
})
function fixture({settings=configuration(), type='ConfigurationBackupEnabledAndEncrypted', status='Violation', keys=keyRows, readKeys, revision=rev} = {}) {
  const calls = []
  const check = {id:id(1), bestPractice:'Configuration backup', type, status}
  const read = async (path, requestedRevision) => {
    calls.push(path)
    assert.equal(requestedRevision,revision)
    const url = new URL(path,'https://vbr.invalid')
    if (url.pathname === '/api/v1/securityAnalyzer/bestPractices') {
      if (revision === '1.3-rev3') return {data:[check],pagination:{total:1,count:1,skip:0,limit:500}}
      return {items:[check]}
    }
    if (path === configBackupPath) return structuredClone(settings)
    if (url.pathname === '/api/v1/encryptionPasswords') {
      if (readKeys) return readKeys(url)
      return {data:keys,pagination:{total:keys.length,count:keys.length,skip:0,limit:500}}
    }
    throw Error('Unexpected upstream path ' + path)
  }
  return {read, calls, settings, check, review:async () => (await reviewConfigBackup(read,revision,base.id)).review}
}

test('combined repair reviews only saved key metadata and preserves every setting outside the selected changes', async () => {
  const f = fixture({revision:'1.3-rev3'})
  const review = await f.review()
  assert.deepEqual(review.passwords,[{id:id(4),name:'Recovery key'}, {id:id(5),name:id(5)}])
  assert.equal(review.passwordId,id(4))
  assert.ok(review.ready && review.enableBackup && review.enableSchedule && review.enableEncryption)
  const changed = await prepareConfigBackup(f.read,'1.3-rev3',{...base, version:review.version, passwordId:id(5)})
  const expected = structuredClone(f.settings)
  expected.isEnabled = expected.schedule.isEnabled = expected.encryption.isEnabled = true
  expected.encryption.passwordId = id(5)
  assert.deepEqual(changed,expected)
  assert.deepEqual(f.settings,configuration())
  assert.equal(confirmsConfigBackup(changed,expected),true)
  for (const wrong of [{isEnabled:false}, {schedule:f.settings.schedule}, {encryption:f.settings.encryption}, {backupRepositoryId:id(19)}, {restorePointsToKeep:3}]) {
    assert.equal(confirmsConfigBackup({...expected,...wrong},expected),false)
  }
  assert.equal(confirmsConfigBackup(null,expected),false)
})

test('backup-only and encryption-only remedies leave unrelated switches and the chosen cadence alone',async () => {
  const b = fixture({type:'ConfigurationBackupEnabled'})
  b.settings.schedule.daily.isEnabled = false
  b.settings.schedule.monthly.isEnabled = true
  const br = await b.review()
  assert.equal(br.ready,true)
  assert.equal(br.enableEncryption,false)
  assert.equal(b.calls.some(path=>path.includes('encryptionPasswords')),false)
  const backupOnly = await prepareConfigBackup(b.read,rev,{...base,version:br.version})
  assert.deepEqual(backupOnly,{...b.settings,isEnabled:true,schedule:{...b.settings.schedule,isEnabled:true}})
  await assert.rejects(prepareConfigBackup(b.read,rev,{...base,version:br.version,passwordId:id(4)}),err=>err.status===400)

  const e = fixture({type:'ConfigurationBackupEncryptionEnabled'})
  e.settings.schedule.daily = null
  const er = await e.review()
  assert.ok(er.ready && er.enableEncryption && !er.enableBackup && !er.enableSchedule)
  const encryptionOnly = await prepareConfigBackup(e.read,rev,{...base,version:er.version,passwordId:id(4)})
  assert.deepEqual(encryptionOnly,{...e.settings,encryption:{...e.settings.encryption,isEnabled:true}})
})

test('only an unresolved finding with a supported type can read or change configuration backup settings',async () => {
  for (const status of ['OK','Suppressed','UnableToCheck','Analyzing','None','NewStatus']) {
    const f = fixture({status})
    await assert.rejects(f.review(),err=>err.status===409)
    assert.equal(f.calls.length,1)
  }
  const other = fixture({type:'FirewallEnabled'})
  await assert.rejects(other.review(),err=>err.status===409)
  assert.equal(other.calls.length,1)
  const f = fixture()
  await assert.rejects(reviewConfigBackup(f.read,rev,id(99)),err=>err.status===404)
  assert.equal(f.calls.length,1)
  const reviewed = await f.review()
  f.check.status = 'Suppressed'
  await assert.rejects(prepareConfigBackup(f.read,rev,{...base,version:reviewed.version,passwordId:id(4)}),err=>err.status===409)
})

test('rechecking current settings prevents overwriting changed configuration or submitting a no-op',async () => {
  const f = fixture()
  const before = await f.review()
  f.settings.notifications.SMTPSettings.futureOption = false
  await assert.rejects(prepareConfigBackup(f.read,rev,{...base, version:before.version, passwordId:id(4)}),err=>err.status===409)
  f.settings.isEnabled = f.settings.schedule.isEnabled = f.settings.encryption.isEnabled = true
  const already = await f.review()
  assert.ok(!already.enableBackup && !already.enableSchedule && !already.enableEncryption)
  await assert.rejects(prepareConfigBackup(f.read,rev,{...base, version:already.version}),err=>err.status===409)
})

test('the password list must be readable and a key must still be present at submission',async () => {
  const keys = [...keyRows]
  const f = fixture({keys})
  const {version} = await f.review()
  keys.splice(0,1)
  for (const passwordId of [undefined,id(4),id(99),nil]) {
    await assert.rejects(prepareConfigBackup(f.read,rev,{...base,version,passwordId}),err=>err.status===400)
  }
  for (const denied of [403,404]) {
    const blocked = fixture({readKeys:async()=>{throw new TopologyRequestError('Unavailable',denied)}})
    const review = await blocked.review()
    assert.equal(review.ready,false)
    assert.deepEqual(review.passwords,[])
    await assert.rejects(prepareConfigBackup(blocked.read,rev,{...base,version:review.version,passwordId:id(4)}),err=>err.status===409)
  }
})

test('a missing destination, unconfigured cadence, or absent encryption credential blocks the repair',async () => {
  const cases = [
    f => {f.settings.backupRepositoryId = null},
    f => {f.settings.backupRepositoryId = nil},
    f => {f.settings.schedule.daily.isEnabled = false},
    f => {f.settings.schedule.daily.localTime = null},
    f => {f.settings.schedule = {isEnabled:false}},
  ]
  for (const change of cases) {
    const f = fixture()
    change(f)
    const review = await f.review()
    assert.equal(review.ready,false)
    await assert.rejects(prepareConfigBackup(f.read,rev,{...base,version:review.version,passwordId:id(4)}),err=>err.status===409)
  }
  const f = fixture({keys:[]})
  assert.equal((await f.review()).ready,false)
})

test('the submission accepts only scoped IDs, version, expected result and explicit confirmation', () => {
  const valid = {...base,version:'b'.repeat(64),passwordId:id(5)}
  assert.equal(remediationAction.safeParse(valid).success,true)
  for (const invalid of [{confirmed:false},{password:'test'},{passwordId:'not-a-uuid'},{sourceKey:'other'},
    {version:''},{id:'../settings'},{expectedStatus:'Suppressed'},{isEnabled:false},{schedule:{}},{path:configBackupPath}]) {
    assert.equal(remediationAction.safeParse({...valid,...invalid}).success,false)
  }
})

test('a partial password inventory cannot authorize encryption even when the selected key was on the first page',async () => {
  const f = fixture({readKeys:async url => {
    const skip = Number(url.searchParams.get('skip'))
    const data = skip === 0 ? [keyRows[0]] : []
    return {data,pagination:{skip,count:data.length,total:2,limit:1}}
  }})
  const review = await f.review()
  assert.equal(review.ready,false)
  assert.deepEqual(review.passwords,[])
  await assert.rejects(prepareConfigBackup(f.read,rev,{...base,version:review.version,passwordId:id(4)}),err=>err.status===409)
})
