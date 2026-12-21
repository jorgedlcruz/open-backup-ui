// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText,file)
const { initialEditor, validProtection, selectVms, policyDraft, runHours } = require('../lib/vbazure/policy-editor')
const options = {
  accounts:[{id:'account'}],repositories:[{id:'repo'}],
  slas:[{id:'sla1',requiresStorage:true,requiresArchive:true},{id:'sla2',requiresStorage:false}],
  storage:[{id:'standard'},{id:'long-term',hasArchive:true}],
}
const editor = params=>initialEditor(options,new URLSearchParams(params))
test('VM selection follows identity across pages, preserves existing rows and skips ineligible items',()=>{
  const first={id:'one',name:'db'}, second={id:'two',name:'db'}
  const items=selectVms([first],[first,second,{id:'three',disabledReason:'unavailable'}],true)
  assert.deepEqual(items,[first,second])
  assert.deepEqual(selectVms(items,[second],false),[first])
  assert.equal(selectVms([],Array.from({length:501},(_,id)=>({id})),true).length,500)
})
test('classic jobs keep schedules independent, honor the hour offset, and default to disabled',()=>{
  const state=editor('kind=classic&slaId=sla1')
  state.snapshots.interval=6
  state.snapshots.hour=3
  state.machines=[{id:'one'}]
  state.name='  VM backup  '
  assert.deepEqual(runHours(state.snapshots),[3,9,15,21])
  const draft=policyDraft(state,options)
  assert.deepEqual(draft.vmIds,['one'])
  assert.deepEqual(draft.backupHours,[1])
  assert.equal(draft.name,'VM backup')
  assert.equal(draft.enabled,false)
  assert.ok(!('slaId' in draft))
  state.backups.on=false
  assert.ok(!('repositoryId' in policyDraft(state,options)))
  assert.equal(validProtection(state,options),true)
  state.snapshots.keep='0'
  assert.equal(validProtection(state,options),false)
  state.snapshots.on=false
  assert.equal(validProtection(state,options),false)
})
test('SLA links select compatible profiles and drop irrelevant storage or schedule fields',()=>{
  const state=editor('kind=sla&slaId=sla1&storageId=standard')
  assert.equal(validProtection(state,options),false)
  state.storageId='long-term'
  assert.equal(validProtection(state,options),true)
  assert.equal(policyDraft(state,options).storageId,'long-term')
  state.slaId='sla2'
  const draft=policyDraft(state,options)
  assert.equal(draft.slaId,'sla2')
  assert.ok(!('storageId' in draft || 'snapshotHours' in draft || 'repositoryId' in draft))
  assert.equal(validProtection(editor('kind=sla&slaId=missing'),options),false)
})
