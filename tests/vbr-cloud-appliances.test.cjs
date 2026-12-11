// Open Backup UI v1.5.0
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true},
}).outputText, file)
const {loadAppliances} = require('../lib/cloud-appliances/load.ts')
const origin = 'https://vbr.example'
test('Azure appliances can share a server ID and have independent detail routes', async () => {
  const calls = []
  const id = '12345678-1234-4abc-8def-123456789012'
  const send = async (path, options) => {
    if (path.endsWith('/extensions')) return {data: [{type:'Azure'}]}
    const skip = options.body.pagination.skip
    calls.push(skip)
    assert.equal(options.method, 'POST')
    assert.equal(options.body.filter.items[0].items[0].value, 'VbForAzure')
    return {data:[{id,name:'Appliance '+skip,type:'VbForAzure',platformServiceDetails:{tag:'service-'+skip}}], pagination:{skip,count:1,total:2}}
  }
  const result = await loadAppliances('azure','source', async path => {
    assert.match(path, /typeFilter=AzureCompute/)
    assert.match(path, /includeHiddenCreds=false/)
    return {data:[{secret:'never exposed'}],pagination:{total:3}}
  }, {origin,send})
  assert.deepEqual(calls, [0,1])
  assert.equal(result.servers.length, 2)
  assert.equal(result.complete, true)
  assert.equal(result.accountCount, 3)
  assert.equal(JSON.stringify(result).includes('never exposed'), false)
  assert.equal(new URL(result.setupUrl).searchParams.get('screen'), 'plugin/server_public_clouds')
})
test('uninstalled or unavailable sources do not produce fictional counts', async () => {
  const absent = await loadAppliances('gcp','source',assert.fail,{origin,send:async()=>({data:[]})})
  assert.equal(absent.enabled,false)
  const partial = await loadAppliances('gcp','source',async()=>{throw Error('Denied')},{origin,send:async path =>
    path.endsWith('/extensions') ? {data:[{type:'GCP'}]} : {data:[],pagination:{total:0}}})
  assert.equal(partial.accountCount,null)
  assert.equal(partial.complete,true)
})
