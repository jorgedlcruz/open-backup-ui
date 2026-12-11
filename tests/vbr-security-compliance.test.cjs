// Open Backup UI v1.5.0
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}
}).outputText,filename)
const {loadCompliance,prepareAction,analyzer,versionOf} = require('../lib/security-compliance/load')
const {actionSchema} = require('../lib/security-compliance/model')
const uuid = n => 'abcdef01-1111-4111-8111-' + String(n).padStart(12,'0')
const check = (n,status='Violation') => ({id:uuid(n),bestPractice:'Check '+n,status})
const sourceKey='a'.repeat(64)
const base={sourceKey,confirmed:true}
test('rev3 paginates check totals; optional schedule or run failures do not hide findings',async()=>{
  const calls=[]
  const read=async(path,revision)=>{
    assert.equal(revision,'1.3-rev3')
    if(path.endsWith('lastRun')||path.endsWith('schedule'))throw Error('Unavailable')
    const url=new URL(path,'https://test.invalid'),skip=Number(url.searchParams.get('skip'))
    calls.push(skip)
    const count=skip===0?2:1
    return {data:Array.from({length:count},(_,i)=>check(skip+i)),pagination:{total:3,count,skip,limit:2}}
  }
  const result=await loadCompliance(read,'1.3-rev3','VBR',sourceKey)
  assert.deepEqual(calls,[0,2]);assert.equal(result.complete,true);assert.equal(result.checks.length,3)
  assert.equal(result.schedule,null);assert.equal(result.runUnavailable,true)
})
test('legacy sources with an items collection do not receive rev3 pagination parameters',async()=>{
  const read=async(path)=>{
    if(path===analyzer+'/bestPractices')return {items:[check(1)]}
    if(path.endsWith('/schedule'))return {dailyScanEnabled:false}
    return {id:uuid(2),state:'Stopped',creationTime:'2026-12-03T00:00:00Z',result:{result:'Success'}}
  }
  const data=await loadCompliance(read,'1.3-rev0','VBR',sourceKey)
  assert.equal(data.checks[0].id,uuid(1));assert.equal(data.lastRun.result.result,'Success');assert.equal(data.schedule.daily,false)
})
test('exclude and include require the current result and target only the reviewed check',async()=>{
  const read=async()=>({items:[check(1)]})
  const exclude={...base,action:'exclude',id:uuid(1),expectedStatus:'Violation',reason:'Reviewed exception'}
  assert.deepEqual(await prepareAction(read,'1.3-rev1',exclude),{path:analyzer+'/bestPractices/'+uuid(1)+'/suppress',method:'POST',body:{note:'Reviewed exception'}})
  const include={...base,action:'reset',id:uuid(1),expectedStatus:'Suppressed'}
  await assert.rejects(prepareAction(read,'1.3-rev1',include),e=>e.status===409)
  const excluded=async()=>({items:[check(1,'Suppressed')]})
  assert.equal((await prepareAction(excluded,'1.3-rev1',include)).path,analyzer+'/bestPractices/'+uuid(1)+'/reset')
  await assert.rejects(prepareAction(read,'1.3-rev1',{...exclude,id:uuid(2)}),e=>e.status===404)
})
test('editing the schedule preserves hidden settings and rejects concurrent edits',async()=>{
  const original={dailyScanEnabled:true,dailyScanLocalTime:'02:45:00',sendScanResults:false,customNotificationSettings:{subject:'Existing subject',future:2},futureSetting:true}
  const read=async()=>original
  // Obtain the reviewed fingerprint exactly as the read endpoint produces it.
  const snap=await loadCompliance(async path=>path.endsWith('/schedule')?original:path.endsWith('/lastRun')?{}:{items:[]},'1.3-rev0','VBR',sourceKey)
  const submit={...base,action:'schedule',daily:true,time:'04:30',mail:snap.schedule.mail,expectedVersion:snap.schedule.version}
  assert.equal(actionSchema.safeParse(submit).success,true)
  const op=await prepareAction(read,'1.3-rev0',submit)
  assert.deepEqual(op.body,{...original,dailyScanLocalTime:'04:30:00'})
  await assert.rejects(prepareAction(async()=>({...original,futureSetting:false}),'1.3-rev0',submit),e=>e.status===409)
  const malformed={...submit,mail:{...submit.mail,enabled:true,recipients:'invalid'}}
  assert.equal(actionSchema.safeParse(malformed).success,false)
  assert.deepEqual(Object.keys(op.body).sort(),Object.keys(original).sort())
})
test('actions allow only fixed operations, IDs and explicit confirmation',async()=>{
  assert.equal(actionSchema.safeParse({...base,action:'analyze',confirmed:false}).success,false)
  assert.equal(actionSchema.safeParse({...base,action:'analyze',url:'https://other.invalid'}).success,false)
  assert.equal(actionSchema.safeParse({...base,action:'resetAll',expectedVersion:versionOf([])}).success,false)
  await assert.rejects(prepareAction(async()=>({id:uuid(1),state:'Working',creationTime:'2026-12-03T00:00:00Z'}),'1.3-rev3',{...base,action:'analyze'}),e=>e.status===409)
})

const {remediation} = require('../lib/security-compliance/guidance')

// EBestPracticeType from the public VBR 1.3-rev3 API contract.
const definedPracticeTypes = `
BackupServerInProductionDomain VbrAndEmOnDifferentMachines BiosUEFIMode SecureBootEnable
SMBSigningEnabled WDigestNotStorePasswordsInMemory WebProxyAutoDiscoveryDisabled TLS1Disabled
TLS1_1Disabled SSLv2Disabled SSLv3Disabled WindowsScriptHostDisabled SMB1ProtocolDisabled
LLMNRDisabled SMBEncryptionEnabled OutdatedSslAndTlsDisabled CSmbSigningAndEncryptionEnabled
CredentialsGuardConfigured LsassProtectedProcess NetBiosDisabled RemoteDesktopServiceDisabled
RemotePowerShellDisabled RemoteRegistryDisabled SMB1Disabled FirewallEnabled
WinRmServiceDisabled MfaEnabledInBackupConsole ImmutableOrOfflineMediaPresence
LossProtectionEnabled ConfigurationBackupEnabled ConfigurationBackupEncryptionEnabled
EmailNotificationsEnabled ContainBackupCopies ReverseIncrementalInUse
PublicCloudTargetJobEncrypted CloudConnectTargetJobEncrypted ManualLinuxHostAuthentication
ConfigurationBackupRepositoryNotLocal ViProxyTrafficEncrypted HardenedRepositoryNotVirtual
TrafficEncryptionEnabled LinuxServersUsingSSHKeys BackupServicesUnderLocalSystem
ConfigurationBackupEnabledAndEncrypted PasswordsRotation HardenedRepositorySshDisabled
OsBucketsInComplianceMode JobsTargetingCloudRepositoriesEncrypted BackupServerUpToDate
PostgreSqlUseRecommendedSettings HardenedRepositoryNotContainsNBDProxies
EncryptionPasswordsComplexityRules CredentialsPasswordsComplexityRules
BackupServerHighAvailabilityEnabled LinuxSshPasswordAuthenticationDisabled
LinuxPreventRootLogin LinuxUseIntrusionDetection LinuxUseSecurityModule LinuxAuditdConfigured
LinuxOsIsFipsEnabled LinuxOsHasVaRandomization LinuxOsUsesTcpSyncookies
LinuxWorldDirectoriesPermissions LinuxDisableProblematicServices LinuxUsePasswordPolicy
LinuxUseAntivirus LinuxUseSecureBoot LinuxGrubPasswordSet LinuxAuditBinariesOwnerIsRoot
LinuxAuditLogDirectoriesOwnerIsRoot
`.trim().split(/\s+/)

test('every defined best practice has instructions, a diagram, verification and official references', () => {
  for (const type of definedPracticeTypes) {
    const guide = remediation({...check(1), type})
    assert.equal(guide.known, true, type)
    assert.ok(guide.why && guide.step && guide.verify, type)
    assert.ok(guide.steps.length >= 2, type)
    assert.equal(guide.diagram.length, 3, type)
    assert.equal(new Set(guide.diagram).size, 3, type)
    assert.ok(guide.sources.length, type)
    for (const source of guide.sources) {
      assert.ok(source.title, type)
      const url = new URL(source.url)
      assert.equal(url.protocol, 'https:', type)
      assert.ok(['helpcenter.veeam.com', 'www.veeam.com', 'learn.microsoft.com'].includes(url.hostname), type)
    }
    assert.equal(Boolean(guide.href), Boolean(guide.link), type)
  }
})

test('new or absent check types preserve the provider finding without inventing a control', () => {
  for (const type of [null, undefined, '', 'FuturePractice', 'constructor', '__proto__']) {
    const finding = {...check(1), bestPractice: 'Review the provider setting', type, note: 'Approved local exception'}
    const guide = remediation(finding)
    assert.equal(guide.known, false)
    assert.equal(guide.why, finding.bestPractice)
    assert.equal(guide.diagram, null)
    assert.equal(guide.href, undefined)
    assert.ok(guide.sources.length > 0)
  }
})
