// Open Backup UI v1.4.0
const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const {test} = require('node:test')
const React = require('react')
const {renderToStaticMarkup} = require('react-dom/server')
const ts = require('typescript')

const root = path.resolve(__dirname, '..')
const resolve = Module._resolveFilename
Module._resolveFilename = function (id, ...args) {
  return resolve.call(this, id.startsWith('@/') ? path.join(root, id.slice(2)) : id, ...args)
}
require.extensions['.tsx'] = require.extensions['.ts'] = (mod, file) => mod._compile(
  ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true},
  }).outputText, file)
require.extensions['.css'] = mod => { mod.exports = {} }

const {I18nProvider} = require('../components/providers/i18n-provider')
const {WorkloadCoverage} = require('../components/overview/workload-coverage')
const {ProtectionActivity} = require('../components/overview/protection-activity')
const {MissedRecoveryPoints} = require('../components/overview/missed-recovery-points')
const {JobsNeedingAttention} = require('../components/overview/jobs-needing-attention')
const {Microsoft365RecoverySessions, RecoveryEvidenceCard} = require('../components/overview/recovery-evidence-card')
const {microsoft365SessionMetric, readHistoryWarning, restoreHistoryWarning, vbmSessionHistoryWarning} = require('../lib/overview/recovery-evidence')
const {PulseActivityGrid} = require('../components/overview/pulse-activity-grid')
const {pulseHref} = require('../lib/overview/pulse-filters')
const {outcomeRate,formatOutcomeRate,meetsOutcomeTarget,parseOutcomeTarget} = require('../lib/overview/outcome-rate')
const {pulseCategoryOptions, pulseBackHref, pulseDataPlatforms, readPulseFilters} = require('../lib/overview/pulse-filters')
const {filterPulseWorkloads} = require('../lib/overview/directory')
const element = React.createElement

test('Microsoft 365 sessions filter precedes paging and retains native session links, times and reported item counts', () => {
  const filters = readPulseFilters(new URLSearchParams('category=vbm-User'), ['vbr', 'vbm'])
  const sessions = Array.from({length: 7}, (_, i) => {
    const id = String(i).padStart(8, '0') + '-0000-4000-8000-000000000000'
    return {id, source:'vbm', kind:'recovery-session', name:'OneDrive session ' + i, sessionId:id,
      workload:'OneDrive', category:'vbm-User', timeBasis:'session-start', at:'2026-12-01T10:00:00Z',
      href:'/vbm/recovery-center/' + id + '#log'}
  })
  sessions[0].reportedRestoredCount = 4
  const others = [
    {kind:'preview',name:'Read receipt'}, {kind:'download',name:'Download receipt'},
    {kind:'item-restored',name:'Recovered document'}, {source:'vbr',name:'VM restore'},
    {category:'vbm-Team',name:'Team session'},
  ].map(overrides => ({...sessions[0], ...overrides}))
  const source = {source:'vbm', data:{rows:[...others, ...sessions], warnings:[], complete:true}}
  const html = renderToStaticMarkup(element(Microsoft365RecoverySessions, {source, days:7, filters}))
  assert.match(html, /Microsoft 365 restore sessions<\/span><strong>7<\/strong>/)
  assert.match(html, /1–5 of 7/)
  assert.match(html, /Start time/)
  assert.match(html, /Restored items · 4/)
  assert.match(html, /title="Session ID · 00000000-0000-4000-8000-000000000000"/)
  assert.match(html, /href="\/vbm\/recovery-center\/00000000-0000-4000-8000-000000000000#log"/)
  assert.doesNotMatch(html, /Team session|VM restore|Recovered document|Read receipt|Download receipt|OneDrive session 5/)

  const card = renderToStaticMarkup(element(RecoveryEvidenceCard, {vbr:null, cloud:source, days:7, filters, revision:0, manualRefresh:0}))
  assert.match(card, /aria-pressed="false">Microsoft 365 restore sessions<strong>7<\/strong>/)
  assert.match(card, /aria-pressed="true">Recovery results/)
  assert.match(card, /Named items restored<\/span><strong>1<\/strong>/)
})

test('unavailable, partial, and empty Microsoft 365 session counts remain distinct', () => {
  const filters = readPulseFilters(new URLSearchParams(), ['vbm'])
  const render = state => renderToStaticMarkup(element(Microsoft365RecoverySessions, {source:{source:'vbm',retry:() => {},...state}, filters, days:1}))
  for (const [state, message] of [
    [{error:'Read access denied.'}, 'Read access denied.'],
    [{error:'Unavailable'}, 'Unavailable'],
    [{}, 'Loading records'],
  ]) {
    const html = render(state)
    assert.match(html, /<strong>—<\/strong>/)
    assert.ok(html.includes(message))
    assert.equal(html.includes('aria-label="Retry · Microsoft 365"'), Boolean(state.error))
    assert.equal(html.includes('href="/vbm/recovery-center"'), Boolean(state.error))
    assert.doesNotMatch(html, /No matching records|<strong>0<\/strong>/)
  }
  const data = {rows:[], warnings:[], complete:true}
  assert.match(render({data}), /<strong>0<\/strong>/)
  for (const warning of [readHistoryWarning, restoreHistoryWarning]) {
    const metric = microsoft365SessionMetric({...data, complete:false, warnings:[warning]}, filters)
    assert.equal(metric.count, 0)
    assert.equal(metric.partial, false)
  }
  const incomplete = {...data, complete:false, warnings:[vbmSessionHistoryWarning]}
  const partial = render({data:incomplete})
  assert.match(partial, /<strong>—<\/strong><small>Partial<\/small>/)
  assert.ok(partial.includes(vbmSessionHistoryWarning))
  const observed = microsoft365SessionMetric({...incomplete, rows:[{source:'vbm', kind:'recovery-session'}]}, filters)
  assert.equal(observed.count, 1)
  assert.equal(observed.partial, true)
})

function historyLinks(html) {
  return [...html.matchAll(/href="(\/overview\/history\?[^"]+)"/g)]
    .map(match=>new URL(match[1].replaceAll('&amp;','&'),'http://localhost').searchParams)
}

function dailyCard(html) {
  const card = html.match(/<section\b[^>]*aria-labelledby="overview-daily"[^>]*>([\s\S]*?)<\/section>/)
  assert.ok(card,'Daily outcomes card')
  return card[1]
}

test('each coverage row links its name, count and arrow to protected workloads of that source and category', () => {
  const platforms = ['vbr','vbm']
  const groups = [...pulseCategoryOptions, {id:'vbr-legacy', platform:'vbr', label:'Legacy workload'}]
    .map(group => ({...group, count:1, children:[{id:'one-subtype',label:'One subtype',count:1}]}))
  const filters = readPulseFilters(new URLSearchParams({category:groups.map(group=>group.id).join(',')}), platforms)
  const sources = platforms.map(platform=>({platform,status:'ready'}))
  const html = renderToStaticMarkup(element(I18nProvider, {initialLocale:'en',initialPreference:'en'},
    element(WorkloadCoverage,{groups,sources,loading:false,filters,days:7,mode:'objects'})))
  const links = [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)]
  const candidates = groups.flatMap(({id,platform}) => [true,false,null].map(protectedValue =>
    ({name:id, category:id, platform, protected:protectedValue, subtype:'one-subtype', jobs:[]})))
  assert.doesNotMatch(html, /aria-label="Workload categories · |aria-controls="pulse-subtypes-/)
  for (const group of groups) {
    const rows = links.filter(([, ,content])=>content.includes('>'+group.label+'</span>') && content.includes('<strong>1</strong>'))
    assert.equal(rows.length,1,group.label)
    assert.match(rows[0][2],/lucide-(?:arrow|chevron)(?:-up)?-right/,group.label)
    const link = new URL(rows[0][1].replaceAll('&amp;','&'),'http://local')
    const params = link.searchParams
    assert.equal(link.pathname,'/overview/workloads')
    assert.equal(params.get('category'),group.id)
    assert.equal(params.has('subtype'),false)
    assert.deepEqual(pulseDataPlatforms(readPulseFilters(params,platforms)),[group.platform])
    const matching = filterPulseWorkloads(candidates,params)
    assert.deepEqual(matching.map(row=>[row.category,row.protected]),[[group.id,true]])
    const back = new URL(pulseBackHref(params,platforms),'http://local').searchParams
    assert.deepEqual([back.get('category'),back.get('days'),back.get('mode')],[filters.categories.join(','),'7','objects'])
  }
})

test('an IaaS deployment opens on platform totals and only the second ring links to workload types', () => {
  const groups = [
    {platform:'vbr',id:'vbr-vms',label:'Virtual machines',count:8},
    {platform:'vbr',id:'vbr-aws-vpc',label:'Amazon VPC',count:4},
    {platform:'vbr',id:'vbr-azure-vm',label:'Azure VM',count:2},
    {platform:'vbm',id:'vbm-Site',label:'Sites',count:3},
  ]
  const sources = [{platform:'vbr',status:'ready'},{platform:'vbm',status:'ready'}]
  const filters = readPulseFilters(new URLSearchParams('source=vbm&category=vbm-Site'), ['vbr','vbm'])
  const renderChart = (group,hasIaas=true) => renderToStaticMarkup(element(I18nProvider,{initialLocale:'en',initialPreference:'en'},
    element(WorkloadCoverage,{groups,sources,filters,group,hasIaas,loading:false,days:7,mode:'objects'})))
  const root = renderChart(null)
  assert.match(root,/All workloads · 17/)
  for (const [section,count] of [['Datacenter',8],['Microsoft 365',3],['IaaS',6]])
    assert.ok(root.includes('>'+section+'</span><strong>'+count+'</strong>'),section)
  assert.doesNotMatch(root,/Amazon VPC|Virtual machines|Azure VM/)
  const centerLink = root.match(/<a\b[^>]*aria-label="All workloads · 17"[^>]*>/)[0]
  const center = new URL(centerLink.match(/href="([^"]+)"/)[1].replaceAll('&amp;','&'),'http://local')
  assert.equal(center.searchParams.get('source'),null)
  assert.equal(center.searchParams.get('category'),null)
  assert.equal(center.searchParams.get('scope'),'source=vbm&category=vbm-Site')
  const iaas = renderChart('iaas')
  assert.match(iaas,/IaaS · 6/)
  assert.match(iaas,/Amazon VPC<\/span><strong>4<\/strong>/)
  assert.match(iaas,/Azure VM<\/span><strong>2<\/strong>/)
  assert.doesNotMatch(iaas,/Virtual machines<\/span>|Sites<\/span>/)
  const destinations = [...iaas.matchAll(/href="([^"]+)"/g)].map(match=>new URL(match[1].replaceAll('&amp;','&'),'http://local').searchParams)
  assert.ok(destinations.length >= 3)
  for(const query of destinations) {
    assert.equal(query.get('source'),'iaas')
    assert.equal(query.get('coverage'),'protected')
    assert.equal(query.get('workloadGroup'),'iaas')
    assert.equal(query.get('scope'),'source=vbm&category=vbm-Site')
  }
  assert.ok(destinations.some(query=>query.get('category')==='vbr-aws-vpc'))
  assert.ok(destinations.some(query=>query.get('category')==='vbr-azure-vm'))
  const flat = renderChart('iaas',false)
  assert.match(flat,/All workloads · 17/)
  assert.doesNotMatch(flat,/data-section="iaas"/)
  assert.match(flat,/Virtual machines<\/span><strong>8<\/strong>/)
})

test('period and daily rates compare succeeded plus warning against classified outcomes', () => {
  const format = (number, options) => new Intl.NumberFormat('en',options).format(number)
  const rate = outcomeRate({success:4,warning:604,failed:206,other:1})
  assert.equal(formatOutcomeRate(rate,format),'74.7%')
  assert.equal(formatOutcomeRate(100-rate,format),'25.3%')
  assert.equal(meetsOutcomeTarget(rate,75),false)
  assert.equal(meetsOutcomeTarget(rate,74),true)
  assert.equal(meetsOutcomeTarget(100,100),true)
  assert.equal(meetsOutcomeTarget(0,0),true)
  for (const other of [0,12]) {
    const undefinedRate=outcomeRate({success:0,warning:0,failed:0,other})
    assert.equal(formatOutcomeRate(undefinedRate,format),'—')
    assert.equal(meetsOutcomeTarget(undefinedRate,0),null)
  }
  for (const invalid of [null,'','-1','25.5','101','bad']) assert.equal(parseOutcomeTarget(invalid),null)
  for (const valid of [0,1,95,100]) assert.equal(parseOutcomeTarget(String(valid)),valid)
})

test('period rate weights each session equally across days, while tiles use their own counts', () => {
  const history = {available:true, complete:true, loading:false, pendingSources:[], warnings:[],
    throughDay:'2026-11-28',sourceAvailability:{vbr:'available'},days:[
      {day:'2026-11-27',counts:{success:0,warning:0,failed:1,other:0}},
      {day:'2026-11-28',counts:{success:3,warning:1,failed:0,other:2}},
    ]}
  const html = renderToStaticMarkup(element(I18nProvider,{initialLocale:'en',initialPreference:'en'},
    element(ProtectionActivity,{mode:'jobs',days:7,history})))
  assert.match(html,/Succeeded or warning<\/span><strong>80%<\/strong>/)
  assert.match(html,/<time dateTime="2026-11-27">27<\/time><strong>0%<\/strong>/)
  assert.match(html,/<time dateTime="2026-11-28">28<\/time><strong>100%<\/strong>/)
})

function render(vbr, days = 7, complete = false) {
  const loading = vbr === 'loading'
  const group = {platform:'vbm', id:'vbm-Site', label:'Sites', count:24, children:[]}
  const pendingSources = loading ? ['vbr'] : []
  const unavailableSources = vbr === 'unavailable' ? ['vbr'] : []
  const sources = [{platform:'vbr', status:vbr, message:vbr === 'unavailable' ? 'Failed to read inventory.' : undefined},
    {platform:'vbm', status:'ready'}]
  const groups = vbr === 'ready' ? [group,{platform:'vbr',id:'vbr-vms',label:'Virtual machines',count:17,children:[]}] : [group]
  const history = {available:true, complete, loading, pendingSources, warnings:[],
    days:[{day:new Date().toISOString().slice(0,10),counts:{success:1,warning:0,failed:0,other:0}}],
    sourceAvailability:{vbm:'partial', ...(loading ? {} : {vbr:vbr === 'ready' ? 'available' : 'unavailable'})}}
  const directory = {available:true, complete:false, loading, pendingSources, unavailableSources, warnings:[],
    overdue:1, awaitingFirst:1, unknown:1}
  return renderToStaticMarkup(element(I18nProvider, {initialLocale:'en',initialPreference:'en'},
    element(ProtectionActivity, {days, mode:'jobs', history,
      coverage:element(WorkloadCoverage, {groups,sources,loading}),
      missedPoints:element(MissedRecoveryPoints,{directory})})))
}

test('combined Pulse cards wait for the slower source before showing totals', () => {
  const waiting = render('loading')
  for (const label of ['Reading protected workloads…','Reading backup activity…','Checking recovery points…']) {
    assert.ok(waiting.includes(label + ' · Datacenter'))
  }
  assert.doesNotMatch(waiting, /All workloads · 24|<strong>24<\/strong>/)
  const ready = render('ready')
  assert.match(ready, /All workloads · 41/)
  assert.match(ready, /Virtual machines/)
  assert.match(ready, /Datacenter \+ Microsoft 365/)
  assert.doesNotMatch(ready, /≥|≈/)
})

test('a failed source is identified next to available totals on all three cards', () => {
  const partial = render('unavailable')
  assert.match(partial, /History is incomplete for this day/)
  assert.doesNotMatch(partial, /No activity reported for this day/)
  assert.match(partial, /All workloads · 24/)
  assert.doesNotMatch(partial, /≥|≈/)
  assert.equal(partial.replace(/<[^>]+>/g, '').split('Datacenter · Unavailable').length - 1, 3)
})

test('the calendar lays out real UTC dates and links days with reported activity to the selected history period', () => {
  for (const days of [7, 14, 30]) {
    const html = dailyCard(render('ready', days, true))
    const tiles = [...html.matchAll(/<time dateTime="([\d-]+)"/gi)].map(match => match[1])
    assert.equal(tiles.length, days)
    const lastDay = Date.parse(tiles.at(-1))
    tiles.forEach((day, index) => {
      assert.equal(Date.parse(day), lastDay - (days - 1 - index) * 86_400_000)
    })
    const dayLinks = historyLinks(html).filter(params=>params.has('day'))
    assert.equal(dayLinks.length, 1)
    assert.deepEqual([dayLinks[0].get('mode'),dayLinks[0].get('days'),dayLinks[0].get('day'),dayLinks[0].has('outcome')],
      ['jobs',String(days),tiles.at(-1),false])
    assert.match(html, /No activity reported for this day\./)
  }
})

test('rolling 24h counts both UTC dates and pins filtered calendar links to their observations', () => {
  const dates = ['2026-11-27','2026-11-28']
  const end = '2026-11-28T09:30:00.000Z'
  const filters = {platforms:['vbr'],allPlatforms:false,categories:['vbr-vms','vbr-computers'],allCategories:false}
  const history = {days:dates.map((day,i)=>({day,counts:{success:i+1,warning:0,failed:0,other:0}})),
    throughDay:dates[1], asOf:{vbr:end}, sourceAvailability:{vbr:'available'}, available:true,
    complete:true, loading:false, pendingSources:[], warnings:[]}
  const html = renderToStaticMarkup(element(I18nProvider,{initialLocale:'en',initialPreference:'en'},
    element(ProtectionActivity,{mode:'jobs',days:1, filters, history})))
  assert.match(html, /<strong>3<\/strong>/)
  const links = historyLinks(dailyCard(html))
  assert.equal(links.length,3)
  for (const params of links) {
    assert.equal(params.get('days'),'1')
    assert.equal(params.get('source'),'vbr')
    assert.equal(params.get('category'),'vbr-vms,vbr-computers')
    assert.equal(params.get('vbrAsOf'),end)
    assert.equal(params.has('vbmAsOf'),false)
  }
  assert.deepEqual(links.filter(params=>params.has('day')).map(params=>params.get('day')),dates)
})

test('daily activity grid renders the saved days, counts and rates with scoped job and object drilldowns', t => {
  t.mock.method(globalThis,'fetch',() => assert.fail('Rendering daily totals must not fetch session detail'))
  const byDay = [
    {day:'2026-11-26',counts:{success:0,warning:2,failed:1,other:4},total:7,rate:'66.7%'},
    {day:'2026-11-28',counts:{success:2,warning:0,failed:0,other:1},total:3,rate:'100%'},
  ]
  for (const mode of ['jobs','objects']) {
    const jobs = mode === 'jobs'
    const platforms = jobs ? ['vbr','vbm'] : ['vbr']
    const categories = jobs ? ['vbr-vms','vbm-User'] : ['vbr-computers']
    const filters = {platforms,categories,allPlatforms:false,allCategories:false}
    const asOf = {vbr:'2026-11-28T10:00:00.000Z',...(jobs ? {vbm:'2026-11-28T09:30:00.000Z'} : {})}
    const history = {days:byDay,asOf,throughDay:'2026-11-28',available:true,complete:true,loading:false,
      warnings:[],pendingSources:[],sourceAvailability:Object.fromEntries(platforms.map(id=>[id,'available']))}
    const overview = renderToStaticMarkup(element(I18nProvider,{initialLocale:'en',initialPreference:'en'},
      element(ProtectionActivity,{mode,days:30,filters,history})))
    assert.doesNotMatch(overview, /aria-label="Outcome"|id="overview-activity"/)
    const overviewLinks = historyLinks(dailyCard(overview)).filter(params=>!params.has('day'))
    assert.equal(overviewLinks.length,1)
    assert.deepEqual([overviewLinks[0].get('source'),overviewLinks[0].get('category'),overviewLinks[0].get('mode'),overviewLinks[0].get('days')],
      [platforms.join(','),categories.join(','),mode,'30'])
    assert.ok(overview.includes(jobs ? 'View sessions' : 'View tasks'))
    const html = renderToStaticMarkup(element(I18nProvider,{initialLocale:'en',initialPreference:'en'},
      element(PulseActivityGrid,{mode,buckets:byDay,totals:{success:2,warning:2,failed:1,other:5},available:true,complete:true,
        href:({day,outcome})=>pulseHref('/overview/history',filters,{mode,days:'30',day,outcome,vbrAsOf:asOf.vbr,vbmAsOf:asOf.vbm})})))
    const toggles = html.match(/<div\b[^>]*aria-label="Outcome"[^>]*>([\s\S]*?)<\/div>/)
    assert.ok(toggles,'Daily grid status filters')
    const buttons = [...toggles[1].matchAll(/<button\b[^>]*aria-pressed="(true|false)"[^>]*>([\s\S]*?)<\/button>/g)]
    assert.deepEqual(buttons.map(match=>[match[1],match[2].replace(/<[^>]*>/g,'')]),[
      ['true','All10'],['false','Succeeded2'],['false','Warning2'],['false','Failed1'],['false','Other5'],
    ])
    const table = html.match(/<table\b[^>]*>([\s\S]*?)<\/table>/)
    assert.ok(table,'Daily activity grid')
    const rows = [...table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)]
      .map(match=>match[1]).filter(row=>historyLinks(row).length)
    const calendar = dailyCard(overview)
    assert.deepEqual(rows.map(row=>historyLinks(row)[0].get('day')),byDay.map(row=>row.day).reverse())
    for (const [index,row] of rows.entries()) {
      const expected = byDay[byDay.length-1-index]
      assert.ok(row.includes('>'+expected.rate+'<'),'Daily rate for '+expected.day)
      assert.ok(calendar.includes('dateTime="'+expected.day+'">'+expected.day.slice(-2)+'</time><strong>'+expected.rate+'</strong>'))
      const anchors = [...row.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)]
        .map(match=>({query:historyLinks(match[0])[0],text:match[1].replace(/<[^>]+>/g,'').trim()}))
      assert.ok(anchors.some(link=>!link.query.has('outcome') && link.text===String(expected.total)),'Day total includes Other')
      const linkedOutcomes = anchors.filter(link=>link.query.has('outcome'))
      assert.deepEqual(linkedOutcomes.map(link=>[link.query.get('outcome'),link.text]).sort(),
        Object.entries(expected.counts).filter(([,count])=>count>0).map(([outcome,count])=>[outcome,String(count)]).sort())
      for (const {query} of anchors) {
        assert.deepEqual([query.get('source'),query.get('category'),query.get('mode'),query.get('days'),query.get('day')],
          [platforms.join(','),categories.join(','),mode,'30',expected.day])
        assert.equal(query.get('vbrAsOf'),asOf.vbr)
        assert.equal(query.get('vbmAsOf'),asOf.vbm ?? null)
      }
    }
  }
})

test('the job attention queue shows job evidence from both sources and distinguishes a missing snapshot from a clean result', () => {
  const job = {source:'vbr',jobId:'a',name:'VM backup',sessionId:'b',status:'failed',latestAt:'2026-11-29T10:00:00.000Z',consecutiveFailures:3,
    lastSuccessAt:'2026-11-26T10:00:00.000Z',href:'/vbr/sessions/b'}
  const cloud = {...job,source:'vbm',name:'Tenant backup',status:'warning',consecutiveFailures:0,lastSuccessAt:null,href:'/vbm/jobs/a/sessions?session=b'}
  const state = (platform,rows) => ({platform,jobHistory:{pending:false,value:{available:true,complete:true,days:[],warnings:[],
    attention:{rows,byCategory:{},failed:rows.filter(r=>r.status==='failed').length,warning:rows.filter(r=>r.status==='warning').length,omitted:0,unlinked:0}}}})
  const display = sources => renderToStaticMarkup(element(I18nProvider,{initialLocale:'en',initialPreference:'en'},
    element(JobsNeedingAttention,{sources,categories:[]})))
  const html = display([state('vbm',[cloud]),state('vbr',[job])])
  assert.ok(html.indexOf('VM backup') < html.indexOf('Tenant backup'))
  assert.match(html,/3 consecutive failures/)
  assert.match(html,/Last success Nov 26/)
  assert.match(html,/No success recorded in this period/)
  assert.match(html,/href="\/vbr\/sessions\/b"/)
  assert.match(html,/href="\/vbm\/jobs\/a\/sessions\?session=b"/)
  assert.match(display([state('vbr',[])]),/No current job failures or warnings/)
  const legacy = {platform:'vbr',jobHistory:{pending:true,value:{available:true,complete:true,days:[],warnings:[]}}}
  const loading = display([legacy])
  assert.match(loading,/Loading records… · Datacenter/)
  assert.doesNotMatch(loading,/No current job failures or warnings/)
})
