// Open Backup UI v1.6.0
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const Module = require('node:module')
const path = require('node:path')
const resolve = Module._resolveFilename
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith('@/') ? path.join(__dirname, '..', id.slice(2)) : id, ...args)
}
require.extensions['.tsx'] = require.extensions['.ts'] = (mod, file) => mod._compile(
  ts.transpileModule(fs.readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true},
  }).outputText,file)
require.extensions['.css'] = mod => { mod.exports = {} }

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

const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { I18nProvider } = require('../components/providers/i18n-provider')
const { useScheduleLabel } = require('../components/vbazure/use-schedule-label')
const { usePlanSummary } = require('../components/vbazure/policy-protection')
const { LOCALES } = require('../lib/i18n/model')

test('VM policies localize generated schedule text and SLA percentages without changing names',()=>{
  const rawName='EveryDay'
  const plan={...options,slas:[{name:rawName,id:'sla1',target:97}]}
  const draft=editor('kind=sla&slaId=sla1')
  const classic=editor('kind=classic')
  classic.backups.keep='1'
  function Review({locale,messages}) {
    const {ruleLabel,repeat,duration}=useScheduleLabel()
    const summary=usePlanSummary()
    for (const [rule,key] of Object.entries({
      EveryDay:'Every day',Everyday:'Every day',WeekDays:'Weekdays',FirstDay:'First day',LastDay:'Last day',
    })) assert.equal(ruleLabel(rule),messages[key],locale+' '+rule)
    assert.equal(repeat(1,'Hour'),messages['Every hour'])
    for(const [unit,count] of [['Hours',1],['Weeks',2],['Months',3]]) {
      const expected=count.toLocaleString(locale,{style:'unit',unit:unit.toLowerCase().slice(0,-1),unitDisplay:'long'})
      assert.equal(duration(count,unit),expected,locale+' '+unit)
    }
    const result=Object.fromEntries(summary(draft,plan))
    assert.equal(result[messages['SLA template']],rawName+' · '+(0.97).toLocaleString(locale,{style:'percent'}))
    assert.equal(Object.fromEntries(summary(classic,options))[messages.Retention],
      (1).toLocaleString(locale,{style:'unit',unit:'day',unitDisplay:'long'}))
    return null
  }
  for(const {code:locale} of LOCALES) {
    const messages=require('../lib/i18n/messages/'+locale+'.json')
    renderToStaticMarkup(React.createElement(I18nProvider,{initialLocale:locale,initialMessages:messages},
      React.createElement(Review,{locale,messages})))
  }
})
