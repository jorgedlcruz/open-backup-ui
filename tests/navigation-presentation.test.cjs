// Open Backup UI v1.6.0
const fs=require('node:fs'),ts=require('typescript'),{test}=require('node:test'),assert=require('node:assert/strict');
const Module = require('node:module'), path = require('node:path');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (id, ...args) {
 return resolve.call(this, id.startsWith('@/') ? path.join(__dirname, '..', id.slice(2)) : id, ...args);
};
require.extensions['.ts'] = require.extensions['.tsx'] = (module, filename) => module._compile(
 ts.transpileModule(fs.readFileSync(filename,'utf8'), {compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
 }}).outputText, filename);
require.extensions['.css'] = module => { module.exports = {} };
const {breadcrumbsForPath,navigationLabels}=require('../lib/navigation/breadcrumbs.ts');
const {protectionColors,protectionTextColors,protectionStatusLabel}=require('../lib/protected-data/colors.ts');
const labels=path=>breadcrumbsForPath(path).map(item=>item.label);
const {sessionHomeFor,sessionHref}=require('../lib/navigation/recovery.ts');

function sidebar(pathname, configuredPlatforms, defaultOpen=true) {
 const {createElement} = require('react');
 const {renderToStaticMarkup} = require('react-dom/server');
 const {PathnameContext} = require('next/dist/shared/lib/hooks-client-context.shared-runtime');
 const {parse} = require('next/dist/compiled/node-html-parser');
 const {SectionNamesProvider} = require('../lib/context/section-names-context');
 const {SidebarProvider} = require('../components/ui/sidebar');
 const {AppSidebar} = require('../components/app-sidebar');
 return parse(renderToStaticMarkup(createElement(PathnameContext.Provider, {value: pathname},
  createElement(SectionNamesProvider, null, createElement(SidebarProvider, {defaultOpen},
   createElement(AppSidebar, {configuredPlatforms}))))));
}

test('the main menu and branding options omit the retired documentation section', () => {
 const {defaultSectionNames} = require('../lib/context/section-names-context');
 assert.ok(!Object.hasOwn(defaultSectionNames, 'documentation'));
 for (const open of [true, false]) {
  const menu = sidebar('/vbazure/jobs', ['vbr','vb365','vbazure','vro','one','kasten'], open);
  assert.equal(menu.querySelector('#sidebar-workspace-documentation'), null);
  assert.equal(menu.querySelector('a[href^="https://helpcenter.veeam.com"]'), null);
  assert.equal(menu.querySelector('a[href^="https://docs.kasten.io"]'), null);
  assert.ok(menu.querySelector('a[href="/settings"]'));
 }
});

test('Azure Lens groups six explicit views independently of the preferred landing link', () => {
 const routes = ['/vbazure/overview', '/vbazure/atlas', '/vbazure/sla', '/vbazure/recovery-readiness', '/vbazure/cost-atlas', '/vbazure/workers'];
 for (const route of routes) {
  const menu = sidebar(route, ['vbazure', 'vbr']);
  const group = menu.querySelector('#sidebar-workspace-vbazure');
  assert.equal(group.querySelector('button[aria-controls="sidebar-azure-lens"]').getAttribute('aria-expanded'), 'true');
  assert.deepEqual(group.querySelectorAll('#sidebar-azure-lens a').map(a => a.getAttribute('href')), routes);
  assert.equal(group.querySelector('a').getAttribute('href'), '/vbazure');
  assert.deepEqual(breadcrumbsForPath(route).slice(1), [{label:'Azure Lens',href:'/vbazure'}, {label:navigationLabels[route]}]);
  assert.deepEqual(group.querySelectorAll('a[aria-current="page"]').map(a => a.getAttribute('href')), [route]);
  assert.equal(menu.querySelector('#sidebar-protection-lens'), null);
 }
 const vbr = sidebar('/vbr/lens/overview', ['vbazure', 'vbr']);
 assert.equal(vbr.querySelector('#sidebar-protection-lens a[aria-current="page"]').getAttribute('href'), '/vbr/lens/overview');
 assert.equal(vbr.querySelector('#sidebar-azure-lens'), null);
});

test('Azure operational pages keep direct links with policy settings separate from Azure Lens', () => {
 const direct = ['/vbazure/jobs', '/vbazure/objects', '/vbazure/recovery-center', '/vbazure/sessions'];
 const details = {'/vbazure/objects/id':direct[1], '/vbazure/restore':direct[2]};
 for (const route of [...direct.slice(1), ...Object.keys(details)]) {
  const group = sidebar(route, ['vbazure']).querySelector('#sidebar-workspace-vbazure');
  assert.equal(group.querySelector('button[aria-controls="sidebar-azure-lens"]').getAttribute('aria-expanded'), 'false');
  assert.equal(group.querySelector('button[aria-controls="sidebar-azure-jobs"]').getAttribute('aria-expanded'), 'false');
  assert.deepEqual(group.querySelectorAll('a').map(a => a.getAttribute('href')), ['/vbazure', ...direct]);
  const selected = group.querySelectorAll('a[data-active="true"]');
  assert.deepEqual(selected.map(a => a.getAttribute('href')), [details[route] || route]);
  assert.equal(selected[0].getAttribute('aria-current'), details[route] ? 'location' : 'page');
 }
});

test('Jobs & Policies expands to the Azure policy list and both template collections, including deep links', () => {
 const root = '/vbazure/jobs';
 const children = [root, root+'/storage-profiles', root+'/slas', root+'/network'];
 for (const [route, current, label] of [
  [root, root, 'Jobs & Policies'],
  [root+'/storage-profiles', children[1], 'Storage profiles'],
  [root+'/slas', children[2], 'SLAs'],
  [root+'/network', children[3], 'Virtual network'],
  [root+'/create', root, 'New policy'],
  [root+'/id', root, 'Job Investigation'],
 ]) {
  const menu = sidebar(route, ['vbazure','vbr']);
  const group = menu.querySelector('#sidebar-workspace-vbazure');
  assert.equal(group.querySelector('button[aria-controls="sidebar-azure-jobs"]').getAttribute('aria-expanded'),'true');
  assert.deepEqual(group.querySelectorAll('#sidebar-azure-jobs a').map(a => a.getAttribute('href')),children);
  assert.deepEqual(group.querySelectorAll('#sidebar-azure-jobs a').map(a => a.text),['All policies','Storage profiles','SLAs','Virtual network']);
  assert.equal(group.querySelector('#sidebar-azure-lens'),null);
  assert.equal(menu.querySelector('#sidebar-jobs-policies'),null);
  const links = group.querySelectorAll('a[aria-current]');
  assert.equal(links.length,1);
  assert.equal(links[0].getAttribute('href'),current);
  assert.equal(links[0].getAttribute('aria-current'),route===current?'page':'location');
  const crumbs=breadcrumbsForPath(route);
  assert.equal(crumbs.at(-1).label,label);
  if(route!==root) assert.deepEqual(crumbs.at(-2),{href:root,label:'Jobs & Policies'});
 }
 const rail = sidebar(root+'/slas',['vbazure'],false).querySelector('#sidebar-workspace-vbazure');
 assert.equal(rail.querySelector('#sidebar-azure-jobs'),null);
 assert.equal(rail.querySelector('a[aria-current="location"]').getAttribute('href'),root);
});

test('Only Azure Lens headers offer the switcher and workspace headers retain their own actions', () => {
 const {createElement} = require('react');
 const {renderToStaticMarkup} = require('react-dom/server');
 const {parse} = require('next/dist/compiled/node-html-parser');
 const {AzureHeader} = require('../components/vbazure/azure-header.tsx');
 const {azureLenses, azureWorkspaces, azureJobSections} = require('../lib/vbazure/navigation.ts');
 for(const item of [...azureLenses,...azureWorkspaces,...azureJobSections.slice(1)]) {
  const header = parse(renderToStaticMarkup(createElement(AzureHeader, {
   view:item.id, refreshing:false, onRefresh:()=>{}, actions:createElement('button',null,'Action'),
  })));
  assert.equal(header.querySelector('h1').text,item.title);
  const buttons=header.querySelectorAll('button');
  assert.deepEqual(buttons.slice(-2).map(button=>button.text),['Refresh','Action']);
  assert.equal(buttons.length,azureLenses.includes(item)?3:2,item.id);
 }
});

test('Kiosk Builder and Overview are separate Protection Pulse destinations for either backup platform', () => {
 const builder = '/overview/kiosk-builder';
 assert.deepEqual(breadcrumbsForPath(builder), [{label:'Protection Pulse'}, {label:'Kiosk Builder'}]);
 for (const platforms of [['vb365'], ['vbr'], ['vbr', 'vb365']]) {
  const menu = sidebar(builder, platforms);
  const pulse = menu.querySelector('#sidebar-workspace-pulse');
  const links = pulse.querySelectorAll('a');
  assert.deepEqual(links.map(link => link.getAttribute('href')), ['/overview', builder]);
  assert.deepEqual(links.map(link => link.getAttribute('data-active')), ['false', 'true']);
  assert.equal(links[1].getAttribute('aria-current'), 'page');
  assert.equal(menu.querySelectorAll(`a[href="${builder}"]`).length, 1);
  assert.equal(menu.querySelector('a[href="/vbr/kiosk-builder"]'), null);
 }
 for (const page of ['/overview', '/overview/workloads', '/overview/history']) {
  const selected = sidebar(page, ['vb365']).querySelectorAll('#sidebar-workspace-pulse a[data-active="true"]');
  assert.deepEqual(selected.map(link => link.getAttribute('href')), ['/overview']);
  assert.equal(selected[0].getAttribute('aria-current'), page === '/overview' ? 'page' : 'location');
 }
 for (const platforms of [[], ['one', 'vro', 'kasten']]) {
  assert.equal(sidebar('/overview', platforms).querySelector(`a[href="${builder}"]`), null);
 }
});

test('session links and breadcrumbs preserve the entry section and source across related runs',()=>{
 for(const [root,tab] of [['/vbr/activity','Sessions'],['/vbr/recovery-center','Recovery Center']]){
  const href=sessionHref(sessionHomeFor(root+'/a'), 'b','source');
  assert.equal(href,root+'/b?sourceKey=source');
  for(const path of [root+'/a',root+'/preparing'])assert.deepEqual(breadcrumbsForPath(path).at(-2),{href:root,label:tab});
 }
 assert.equal(breadcrumbsForPath('/vbr/recovery-center/batches/b').at(-1).label,'VM recovery group');
 assert.equal(sessionHomeFor('/vbr/recovery-centerish/a'),'/vbr/activity');
});

test('primary VBR trails use the same platform and actual menu names',()=>{
 assert.deepEqual(labels('/vbr/jobs'),['Veeam Backup & Replication','Jobs & Policies']);
 assert.deepEqual(labels('/vbr/protected-data'),['Veeam Backup & Replication','Protected Data']);
 assert.deepEqual(labels('/vbr/topology'),['Veeam Backup & Replication','Protection Topology']);
 assert.deepEqual(labels('/analytics/alarms'),['Veeam ONE','Alarms Overview']);
 for(const [path,label] of Object.entries(navigationLabels))assert.equal(labels(path).at(-1),label,path);
});

test('Microsoft 365 recovery sessions have a route-specific breadcrumb and keep the center link',()=>{
 const home='/vbm/recovery-center',id='7708a5f1-aafc-4467-a8f0-eeb88b509609'
 const trail=breadcrumbsForPath(home+'/'+id.toUpperCase()+'/',{vbm:'Cloud Backup'})
 assert.deepEqual(trail,[{label:'Cloud Backup'},{label:'Recovery Center',href:home},{label:'Recovery session',reference:'7708a5f1'}])
 assert.equal(breadcrumbsForPath(home+'/'+id.replace('7708a5f1','12345678')).at(-1).reference,'12345678')
 assert.deepEqual(labels(home),['Veeam Backup for Microsoft 365','Recovery Center'])
 assert.deepEqual(labels(home+'/invalid'),[])
})
test('infrastructure, inventory and identity trails preserve their menu parents',()=>{
 assert.deepEqual(labels('/vbr/infrastructure/repositories'),['Veeam Backup & Replication','Backup Infrastructure','Backup Repositories']);
 assert.deepEqual(labels('/vbr/inventory/protection-groups'),['Veeam Backup & Replication','Inventory','Physical and Cloud']);
 assert.deepEqual(labels('/settings/identity/users'),['Settings','Identity','Users']);
});
test('detail pages link to the proper collection without exposing UUIDs as breadcrumb names',()=>{
 const id='00000000-0000-4000-8000-000000000001';
 for(const [path,parent,last] of [
  ['/vbr/protected-data/restore-points','/vbr/protected-data','Restore Points'],
  ['/vbr/jobs/'+id,'/vbr/jobs','Job Investigation'],
  ['/vbr/workloads/'+id,'/vbr/protected-data','Workload Inspection'],
  ['/vbr/sessions/'+id,'/vbr/jobs','Session Investigation'],
  ['/vbm/jobs/'+id+'/sessions','/vbm/jobs','Session History'],
  ['/vbm/infrastructure/proxies/'+id,'/vbm/infrastructure/proxies','Proxy Details'],
 ]){const trail=breadcrumbsForPath(path);assert.equal(trail.at(-2).href,parent);assert.equal(trail.at(-1).label,last);assert.equal(JSON.stringify(trail).includes(id),false)}
});
test('saved report workspaces lead back to Saved Reports, not the catalog',()=>{
 assert.equal(breadcrumbsForPath('/analytics/reports/saved-123').at(-2).href,'/analytics/saved-reports');
 assert.equal(breadcrumbsForPath('/analytics/reports/template-123').at(-2).href,'/analytics/reports');
});
test('Lens views and job creation screens have specific names rather than generic Operations labels',()=>{
 assert.deepEqual(labels('/vbr/lens/capacity'),['Veeam Backup & Replication','Protection Lens','Capacity Watch']);
 assert.deepEqual(labels('/overview'),['Protection Pulse','Overview']);
 assert.deepEqual(breadcrumbsForPath('/overview/workloads'),[{label:'Protection Pulse'},{label:'Overview',href:'/overview'},{label:'Workloads'}]);
 assert.equal(breadcrumbsForPath('/overview/history').at(-1).label,'Backup activity');
 assert.deepEqual(labels('/vbr/lens/operations'),['Veeam Backup & Replication','Protection Lens','Job Operations']);
 assert.equal(labels('/vbr/jobs/create-backup-copy').at(-1),'Create Backup Copy Job');
});
test('custom platform names follow the sidebar and unsupported paths do not invent a trail',()=>{
 assert.equal(breadcrumbsForPath('/vbm/protected-items',{vbm:'Cloud Backup'}).at(0).label,'Cloud Backup');
 assert.deepEqual(breadcrumbsForPath('/connect'),[]);
 assert.deepEqual(breadcrumbsForPath('/vbr/jobstuff'),[]);
 assert.deepEqual(labels('/vbr/jobs/'),labels('/vbr/jobs'));
});
test('RPO colors retain blue/orange semantics and never conflate absent points with an RPO breach',()=>{
 assert.equal(protectionColors['Within threshold'],'#0073e6');
 assert.equal(protectionColors['Outside threshold'],'#d95319');
 assert.notEqual(protectionColors['No restore points'],protectionColors['Outside threshold']);
 assert.equal(protectionStatusLabel('Within threshold'),'Within RPO');
 assert.equal(protectionStatusLabel('Outside threshold'),'Outside RPO');
 assert.equal(protectionStatusLabel('Unknown'),'Recovery age unknown');
});
test('HexMap text meets normal-text contrast on every semantic fill in either theme',()=>{
 const luminance=color=>color.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
 for(const [status,fill] of Object.entries(protectionColors)){const a=luminance(fill),b=luminance(protectionTextColors[status]);assert.ok((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5,status)}
});

test('settings sections link to the hub and Exit settings accepts only workspace locations',()=>{
 const {isSettingsPath,settingsReturnPath}=require('../lib/navigation/settings.ts');
 assert.deepEqual(breadcrumbsForPath('/settings/licensing'),[{label:'Settings',href:'/settings'},{label:'Licensing'}]);
 assert.deepEqual(labels('/settings/updates'),['Settings','Updates']);
 assert.deepEqual(breadcrumbsForPath('/settings/mcp'),[{label:'Settings',href:'/settings'},{label:'MCP'}]);
 for(const path of ['/settings','/settings/licensing'])assert.equal(isSettingsPath(path),true);
 assert.equal(isSettingsPath('/settings-other'),false);
 assert.equal(settingsReturnPath('/vbm/jobs/a?filter=active#results'),'/vbm/jobs/a?filter=active#results');
 assert.equal(settingsReturnPath('/overview'),'/overview');
 assert.equal(settingsReturnPath('/overview/workloads?status=overdue'),'/overview/workloads?status=overdue');
 for(const invalid of [null,'//other.example/vbm','/\\other.example/vbr','https://other.example','/settings/licensing','/api/settings','/vbr/../settings'])assert.equal(settingsReturnPath(invalid),'/dashboard');
});
