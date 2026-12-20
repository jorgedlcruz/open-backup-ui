// Open Backup UI v1.6.0
const {test}=require('node:test')
const assert=require('node:assert/strict')
const https=require('node:https')
const fs=require('node:fs')
const {EventEmitter}=require('node:events')
const {Readable}=require('node:stream')
const ts=require('typescript')
require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText,file)
const {readAzureVmRuntime}=require('../lib/server/azure-vm-arm.ts')
const source='test-appliance',tenant='12345678-1234-4123-8123-123456789abc',sub='11223344-1122-4411-8811-112233445566'
const base='/subscriptions/'+sub+'/resourceGroups/Example/providers/Microsoft.'
const vm=base+'Compute/virtualMachines/Test',nic=base+'Network/networkInterfaces/Test',pip=base+'Network/publicIPAddresses/Test'
const config=nic+'/ipConfigurations/primary'
const resource={tenantId:tenant,subscriptionId:sub,azureId:vm,azureEnvironment:'Global'}
const read=(item=resource,signal=new AbortController().signal)=>readAzureVmRuntime(source,item,signal)
const settings={VBAZURE_ARM_SOURCE_ID:source,VBAZURE_ARM_TENANT_ID:tenant,VBAZURE_ARM_CLIENT_ID:'10101010-1010-4101-a101-012345670000'}

function azure(t) {
  const calls=[]
  const data={
    [vm]:{id:vm,properties:{instanceView:{statuses:[{code:'ProvisioningState/succeeded'},{code:'PowerState/deallocated'}]},
      networkProfile:{networkInterfaces:[{id:nic}]}}},
    [nic]:{id:nic,properties:{virtualMachine:{id:vm.toUpperCase()},ipConfigurations:[
      {id:config,name:'primary',properties:{privateIPAddress:'10.1.2.3',publicIPAddress:{id:pip}}},
      {name:'second',properties:{privateIPAddress:'fd00::4'}},
    ]}},
    [pip]:{id:pip,properties:{ipConfiguration:{id:config},ipAddress:'203.0.113.1'}},
  }
  Object.assign(process.env,settings,{VBAZURE_ARM_CLIENT_SECRET:t.name})
  t.mock.method(https,'request',(options,cb)=>{
    const emitter=new EventEmitter()
    emitter.end=body=>{
      calls.push({...options,body})
      const route=options.path.split('?')[0]
      const payload=options.method==='POST'?{access_token:'fixture',token_type:'Bearer',expires_in:3600}:data[route]
      const reply=Readable.from([Buffer.from(JSON.stringify(payload||{}))])
      reply.statusCode=payload?.status || (payload?200:404)
      cb(reply)
    }
    return emitter
  })
  return {calls,data}
}

test('ARM requests require explicit source and tenant binding, commercial cloud and a valid VM ID',async t=>{
  const {calls}=azure(t)
  for (const azureId of [vm+'/child',vm+'?api-version=1',vm+'#anything',vm+'\\other',vm+'%2f',vm.replace('/Example/','/../'),nic,'https://invalid/']) {
    assert.equal(await read({...resource,azureId}),undefined)
  }
  assert.equal(await read({...resource,subscriptionId:tenant}),undefined)
  assert.equal(await read({...resource,tenantId:sub}),undefined)
  assert.equal(await read({...resource,azureEnvironment:'China'}),undefined)
  assert.equal(await read(resource,AbortSignal.abort()),undefined)
  process.env.VBAZURE_ARM_SOURCE_ID='other'
  assert.equal(await read(),undefined)
  process.env.VBAZURE_ARM_SOURCE_ID=source
  delete process.env.VBAZURE_ARM_CLIENT_SECRET
  assert.equal(await read(),undefined)
  assert.equal(calls.length,0)
})

test('ARM reads live power and both address families with verified TLS and scoped token reuse',async t=>{
  const {calls,data}=azure(t)
  assert.deepEqual(await read(),{powerState:'Stopped (deallocated)',privateIps:['10.1.2.3','fd00::4'],publicIps:['203.0.113.1']})
  assert.deepEqual(calls.map(call=>call.hostname),['login.microsoftonline.com',...Array(3).fill('management.azure.com')])
  assert.ok(calls.every(call=>call.rejectUnauthorized===true))
  assert.equal(calls[0].path,'/'+tenant+'/oauth2/v2.0/token')
  const params=new URLSearchParams(calls[0].body)
  assert.equal(params.get('grant_type'),'client_credentials')
  assert.equal(params.get('scope'),'https://management.azure.com/.default')
  assert.equal(params.get('client_secret'),t.name)
  assert.ok(calls.slice(1).every(call=>call.method==='GET' && call.headers.Authorization==='Bearer fixture' && !call.body))
  assert.match(calls[1].path,/\$expand=instanceView/)
  data[vm].properties.instanceView.statuses=[{code:'PowerState/running'}]
  delete data[nic].properties.ipConfigurations[0].properties.publicIPAddress
  assert.deepEqual(await read(),{powerState:'Running',privateIps:['10.1.2.3','fd00::4'],publicIps:[]})
  assert.equal(calls.filter(call=>call.method==='POST').length,1)
  process.env.VBAZURE_ARM_CLIENT_SECRET='rotated-test-value'
  await read()
  assert.equal(calls.filter(call=>call.method==='POST').length,2)
})

test('unavailable or unrelated addresses are never reported as confirmed empty',async t=>{
  const {data,calls}=azure(t)
  data[pip].properties.ipConfiguration.id=config+'-other'
  const partial={powerState:'Stopped (deallocated)',privateIps:['10.1.2.3','fd00::4']}
  assert.deepEqual(await read(),partial)
  data[pip].status=403
  assert.deepEqual(await read(),partial)
  data[nic].properties.ipConfigurations[0].properties.publicIPAddress.id=pip.replace(sub,tenant)
  assert.deepEqual(await read(),partial)
  assert.ok(calls.every(c=>!c.path.startsWith('/subscriptions/'+tenant)))
  data[nic].properties.virtualMachine.id=vm+'-other'
  assert.deepEqual(await read(),{powerState:'Stopped (deallocated)'})
  data[vm].properties.networkProfile.networkInterfaces=[{id:'https://example.invalid'}]
  assert.deepEqual(await read(),{powerState:'Stopped (deallocated)'})
  assert.ok(!calls.some(c=>c.path.includes('example.invalid')))
  delete data[vm].properties.instanceView
  assert.equal(await read(),undefined)
})

test('redirects, mismatched resources and excessive fanout do not produce fabricated VM facts',async t=>{
  const {data,calls}=azure(t)
  data[vm].status=302
  assert.equal(await read(),undefined)
  assert.equal(calls.length,2)
  delete data[vm].status
  data[vm].id=vm+'2'
  assert.equal(await read(),undefined)
  data[vm].id=vm
  data[vm].properties.networkProfile.networkInterfaces=Array(20).fill({id:nic})
  assert.deepEqual(await read(),{powerState:'Stopped (deallocated)'})
  assert.ok(!calls.some(c=>c.path.startsWith(nic)))
})
