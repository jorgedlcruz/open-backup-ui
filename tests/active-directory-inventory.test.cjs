// Open Backup UI v1.4.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const ts=require('typescript')
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,file)
const {forest,describeForest,command,forestPayload}=require('../lib/ad-inventory/model.ts')
const id='ad417815-b1a6-495e-b04e-dd5fbe101d3b'
const found={rootDomainFqdn:'ad.example.com',rootDomainAdId:id,domainControllers:[{dcObjectGuid:id,domainName:'ad.example.com',fqdn:'dc01.ad.example.com'}]}
const options={mode:'Passive',description:'',frequency:1,unit:'Days',retention:{daily:0,weekly:2,monthly:0,yearly:0},requireAll:true,
  catchAll:[],installAgents:false,daily:true,localTime:'17:03',rescan:false}
test('forest inventory counts domain controllers once across nested domains and preserves unavailable topology',()=>{
  const base={id,rootDomainFqdn:'ad.example.com',connectionStatus:'Connected'}
  const dc={fqdn:'dc01.ad.example.com',status:'Protected'}
  const child={dnsRoot:'child.ad.example.com',status:'Protected',domainControllers:[dc],childDomains:[]}
  const summary=describeForest(forest.parse({...base,domains:[{...child,dnsRoot:'ad.example.com',childDomains:[child]}]}))
  assert.equal(summary.controllers.length,1)
  assert.equal(summary.topologyKnown,true)
  assert.equal(describeForest(forest.parse(base)).topologyKnown,false)
})
test('discovery requires a DNS name and certificate; registration binds the source and requires explicit review',()=>{
 const input={sourceKey:'a'.repeat(64),action:'discover',credentialsId:id,serverName:'dc01.ad.example.com',thumbprint:'aa'.repeat(20)}
 assert.ok(command.safeParse(input).success)
 for(const value of ['10.0.1.1','https://example.com','bad/host','LOCALHOST'])assert.equal(command.safeParse({...input,serverName:value}).success,false)
 assert.equal(command.safeParse({...input,thumbprint:''}).success,false)
 const form={action:'register',sourceKey:input.sourceKey,credentialsId:id,confirmed:true,discovery:found,settings:options}
 assert.ok(command.safeParse(form).success)
 assert.equal(command.safeParse({...form,confirmed:false}).success,false)
 assert.equal(command.safeParse({...form,settings:{...options,mode:'Active'}}).success,false)
 const payload=forestPayload(id,found,options)
 assert.deepEqual(payload.slaRequirements.frequency,{isEnabled:true,interval:1,unit:'Days'})
 assert.deepEqual(payload.slaRequirements.retention.weekly,{isEnabled:true,backups:2})
 assert.equal(payload.schedule.daily.localTime,'17:03:00')
 assert.equal(payload.catchAllJobs,undefined)
 assert.deepEqual(payload.domainControllers,found.domainControllers)
})
