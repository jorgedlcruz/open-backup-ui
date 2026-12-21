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
const {readSpend,ArmError}=require('../lib/server/azure-vm-arm.ts')

const sub='11223344-1122-4411-8811-112233445566'
const reader={tenantId:'12345678-1234-4123-8123-123456789abc',clientId:'10101010-1010-4101-a101-012345670000',
  secret:'fixture',costs:true,scopes:[{subscriptionId:sub,groups:['Vault']}]}
const read=()=>readSpend('fixture',reader,new Date('2024-02-29T12:00Z'))
const path='/subscriptions/'+sub+'/providers/Microsoft.CostManagement/query'
const origin='https://management.azure.com'
const url=origin+path
const id='/subscriptions/'+sub+'/resourceGroups/Vault/providers/Microsoft.Storage/storageAccounts/x'
const columns=['PreTaxCost','CostUSD','UsageDate','ResourceId','Currency'].map(name=>({name}))
const rows=[[4,5,20240229,id,'GBP']]
const page=(nextLink=null,extra={})=>({value:{properties:{columns,rows,nextLink,...extra}}})

function mockAzure(t) {
  const calls=[],queue=[]
  t.mock.method(https,'request',(options,callback)=>{
    const req=new EventEmitter()
    req.end=body=>{
      let reply
      if(options.hostname==='login.microsoftonline.com') {
        reply={value:{access_token:'fixture',token_type:'Bearer',expires_in:0}}
      } else {
        calls.push({...options,body:JSON.parse(body)})
        reply=queue.shift()
        assert.ok(reply,'Unexpected billing request')
      }
      const response=Readable.from([Buffer.from(reply.raw??JSON.stringify(reply.value??{}))])
      response.statusCode=reply.status??200
      response.headers=reply.headers??{}
      callback(response)
    }
    return req
  })
  return {calls,queue}
}

test('billing continuation reuses the original path, version, scope and body, merging all charges once',async t=>{
  const {calls,queue}=mockAzure(t)
  queue.push(page(origin+':443'+path+'?api-version=2021-10-01&%24skiptoken=a%2Bb%2F%3D'),
    page(url+'?$skiptoken=abc+xyz'),page(null,{rows:[[-1,-1.25,20240229,id,'GBP']]}))
  const [result]=await read()
  assert.deepEqual(result.days,[{date:'2024-02-29',currency:'GBP',actual:7}])
  assert.deepEqual(result.lines.map(({actual,usd})=>[actual,usd]),[[4,5],[4,5],[-1,-1.25]])
  const base=path+'?api-version=2025-03-01'
  assert.deepEqual(calls.map(c=>c.path),[base,base+'&$skiptoken=a%2Bb%2F%3D',base+'&$skiptoken=abc%2Bxyz'])
  for (const call of calls) {
    assert.equal(call.hostname,'management.azure.com')
    assert.equal(call.rejectUnauthorized,true)
    assert.equal(call.method,'POST')
    assert.deepEqual(call.body,calls[0].body)
    assert.equal(call.signal,calls[0].signal)
  }
})

test('only an initial HTTP 400 allows a single aggregate query retaining the same scope',async t=>{
  const {calls,queue}=mockAzure(t)
  queue.push({status:400},page(null,{columns:['Currency','UsageDate','PreTaxCost'].map(name=>({name})),rows:[['GBP',20240229,4]]}))
  const [result]=await read()
  assert.deepEqual(result.days,[{date:'2024-02-29',currency:'GBP',actual:4}])
  assert.equal(result.lines,undefined)
  const [detail,aggregate]=calls.map(c=>c.body.dataset)
  assert.equal(detail.grouping[0].name,'ResourceId')
  assert.equal(detail.aggregation.totalCostUSD.name,'CostUSD')
  assert.deepEqual(aggregate,{granularity:'Daily',aggregation:{totalCost:{name:'PreTaxCost',function:'Sum'}},filter:detail.filter})
  assert.deepEqual(aggregate.filter.dimensions.values,['Vault'])
  queue.push({status:400},{status:400})
  await assert.rejects(read(),ArmError)
  assert.equal(calls.length,4)
})

test('refuse unrelated routes, credentials, redirects, bad tokens, malformed or incomplete first pages without retry',async t=>{
  const {calls,queue}=mockAzure(t)
  const invalidLinks=[path,origin+path+'/../query',url.replace('https:','http:'),origin+':444'+path,
    origin+'.example.test'+path,'https://foo@management.azure.com'+path,url.replace(sub,reader.tenantId),url+'/extra']
    .map(route=>route+'?$skiptoken=test')
  for (const query of ['','$skiptoken=','$skiptoken=test#fragment','$skiptoken=test&bad=1','$skiptoken=a&%24skiptoken=b',
    '$skiptoken=a%0Db','$skiptoken=%ZZ','$skiptoken=test&api-version=bad']) invalidLinks.push(url+'?'+query)
  for (const reply of [...invalidLinks.map(link=>page(link)),{status:302,headers:{location:url}},{status:403},{status:500},
    {raw:'invalid'},{value:{...page().value,nextLink:url+'?$skiptoken=test'}},page(null,{partial:true})]) {
    calls.length=0
    queue.push(reply)
    await assert.rejects(read())
    assert.equal(calls.length,1)
  }
})

test('continuation failures never return partial totals or trigger a fallback',async t=>{
  const {calls,queue}=mockAzure(t)
  const next=url+'?$skiptoken=more'
  for (const reply of [{status:400},{status:204},page(next),page(null,{columns:[...columns].reverse()}),
    page(null,{error:{}}),page(null,{partial:true}),page(null,{rows:[]}),page(null,{rows:[[]]})]) {
    calls.length=0
    queue.push(page(next),reply)
    await assert.rejects(read())
    assert.equal(calls.length,2)
  }
})

test('a 429 on any page retains the longest provider retry window',async t=>{
  const {calls,queue}=mockAzure(t)
  for (const initial of [[],[page(url+'?$skiptoken=more')]]) {
    calls.length=0
    queue.push(...initial,{status:429,headers:{'retry-after':'10','x-ms-ratelimit-microsoft.costmanagement-qpu-retry-after':'120'}})
    const start=Date.now()
    await assert.rejects(read(),error=>error instanceof ArmError && error.retryAt>=start+120_000)
    assert.equal(calls.length,initial.length+1)
  }
})

test('page and cumulative row limits reject the whole bill',async t=>{
  const {calls,queue}=mockAzure(t)
  for(let i=0;i<8;i++) queue.push(page(url+'?$skiptoken='+i))
  await assert.rejects(read(),/incomplete/)
  assert.equal(calls.length,8)
  const bulk={columns:['Currency','UsageDate','PreTaxCost'].map(name=>({name})),rows:Array(12501).fill(['GBP',20240229,1])}
  queue.push(page(url+'?$skiptoken=more',bulk),page(null,bulk))
  await assert.rejects(read(),/incomplete/)
  assert.equal(calls.length,10)
})
