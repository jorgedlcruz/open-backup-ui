// Open Backup UI v1.6.0
import { lenses } from '../lens/navigation'
import { azureJobSections, azureLenses } from '../vbazure/navigation'
import { pluginPlatforms } from '../inventory-catalog/platforms'
import { recoverySessionReference } from '../vbm-recovery/presentation'

export const navigationLabels: Record<string,string> = {
  '/overview':'Overview', '/overview/workloads':'Workloads', '/overview/history':'Backup activity',
  '/overview/kiosk-builder':'Kiosk Builder',
  '/vbr/activity':'Sessions',
  '/vbr/security-compliance':'Security & Compliance',
  '/vbr/jobs/cloud-policies':'Cloud Policies',
  '/vbr/inventory':'Inventory', '/vbr/inventory/active-directory':'Active Directory',
  '/vbr/recovery-center':'Recovery Center',
  '/settings':'Settings', '/settings/updates':'Updates', '/settings/cache':'Data cache',
  '/vbr/lens':'Protection Lens', '/vbr/topology':'Protection Topology', '/vbr/threat-center':'Ransomware Detection',
  '/vbr/jobs':'Jobs & Policies', '/vbr/jobs/profiles':'Policy Profiles', '/vbr/policies':'Policy Profiles', '/vbr/protected-data':'Protected Data',
  '/vbr/inventory/virtual':'Virtual Infrastructure', '/vbr/inventory/protection-groups':'Physical and Cloud',
  '/vbr/inventory/unstructured':'Unstructured Data', '/vbr/inventory/entra':'Microsoft Entra ID',
  '/vbr/infrastructure/repositories':'Backup Repositories', '/vbr/infrastructure/proxies':'Proxies & workers', '/vbr/infrastructure/managed-servers':'Managed Servers',
  '/vbm/dashboard':'Dashboard', '/vbm/jobs':'Backup Jobs', '/vbm/protected-items':'Protected Objects', '/vbm/organizations':'Organizations', '/vbm/recovery-center':'Recovery Center',
  '/vbm/infrastructure/repositories':'Backup Repositories', '/vbm/infrastructure/proxies':'Backup Proxies',
  '/analytics/threat-center':'Threat Center', '/analytics/alarms':'Alarms Overview', '/analytics/dashboards':'Dashboards',
  '/analytics/reports':'Report Catalog', '/analytics/saved-reports':'Saved Reports',
  '/settings/licensing':'Licensing', '/settings/data-sources':'Data Sources', '/settings/branding':'Branding',
  '/settings/data-sources/azure':'Azure access',
  '/settings/ai-settings':'AI Integrations', '/settings/mcp':'MCP', '/settings/telemetry':'Telemetry',
  '/settings/identity/users':'Users', '/settings/identity/roles':'Roles', '/settings/identity/applications':'Applications',
  '/vro':'Recovery Plans', '/k10':'Overview',
  '/vbazure':'Azure Lens', '/vbazure/overview':'Overview', '/vbazure/atlas':'Object Atlas', '/vbazure/cost-atlas':'Cost Atlas',
  '/vbazure/sla':'SLA Radar', '/vbazure/workers':'Worker Insights',
  '/vbazure/jobs':'Jobs & Policies', '/vbazure/objects':'Protected Data', '/vbazure/sessions':'Sessions',
  '/vbazure/jobs/create':'New policy',
  ...Object.fromEntries(azureJobSections.filter(item=>item.id!=='jobs').map(item=>[item.href,item.title])),
  '/vbazure/recovery-center':'Recovery Center',
  '/vbazure/recovery-readiness':'Recovery Readiness',
}
export type Breadcrumb = { label:string; href?:string; reference?:string }
type Section = 'vbr'|'vbm'|'vbazure'|'analytics'|'administration'|'vro'|'k10'
const defaults:Record<Section,string>={vbr:'Veeam Backup & Replication',vbm:'Veeam Backup for Microsoft 365',vbazure:'Veeam Backup for Microsoft Azure',analytics:'Veeam ONE',administration:'Administration',vro:'Veeam Recovery Orchestrator',k10:'Kasten K10'}
const detailLabels:Record<string,string>={
  '/vbazure/jobs':'Job Investigation','/vbazure/objects':'Restore Points',
  '/vbr/security-compliance':'Security check', '/vbr/inventory/active-directory':'Forest details',
  '/vbr/activity':'Session Investigation',
  '/vbr/recovery-center':'Recovery session',
  '/vbr/jobs':'Job Investigation','/vbr/protected-data':'Restore Points',
  '/vbr/infrastructure/repositories':'Repository Details','/vbr/infrastructure/proxies':'Proxy Details','/vbr/infrastructure/managed-servers':'Server Details',
  '/vbr/inventory/protection-groups':'Protection Group Details','/vbr/inventory/unstructured':'Source Details',
  '/vbm/jobs':'Session History','/vbm/protected-items':'Restore Points','/vbm/organizations':'Organization Details',
  '/vbm/infrastructure/repositories':'Repository Details','/vbm/infrastructure/proxies':'Proxy Details','/analytics/reports':'Report Workspace',
}

export function breadcrumbsForPath(pathname:string,sectionNames:Partial<Record<Section,string>>={}):Breadcrumb[] {
  const path=pathname.replace(/\/$/,'') || '/'
  if(path==='/overview' || path==='/overview/kiosk-builder')return [{label:'Protection Pulse'},{label:navigationLabels[path]}]
  if(path==='/overview/workloads' || path==='/overview/history')return [{label:'Protection Pulse'},{label:'Overview',href:'/overview'},{label:navigationLabels[path]}]
  if(path==='/settings')return [{label:'Settings'}]
  if(path.startsWith('/settings/')){
    const label=navigationLabels[path]
    if(!label)return []
    const trail:Breadcrumb[]=[{label:'Settings',href:'/settings'}]
    if(path==='/settings/data-sources/azure')trail.push({label:'Data Sources',href:'/settings/data-sources'})
    if(path.startsWith('/settings/identity/'))trail.push({label:'Identity'})
    return [...trail,{label}]
  }
  const section=path.split('/')[1] as Section
  if(!defaults[section])return []
  const trail:Breadcrumb[]=[{label:sectionNames[section] || defaults[section]}]
  const parent=(href:string)=>({label:navigationLabels[href],href})
  if(path==='/vbazure/restore')return [...trail,parent('/vbazure/recovery-center'),{label:'Recovery'}]
  if(path.startsWith('/vbazure/jobs/') && navigationLabels[path])return [...trail,parent('/vbazure/jobs'),{label:navigationLabels[path]}]
  const azureLens=azureLenses.find(item=>item.href===path)
  if(azureLens)return [...trail,parent('/vbazure'),{label:azureLens.title}]
  const lens=lenses.find(item=>item.href===path)
  if(lens)return [...trail,parent('/vbr/lens'),{label:lens.title}]
  if(path==='/vbr/lens/deployment/bottlenecks')return [...trail,parent('/vbr/lens'),{label:'Deployment insights',href:'/vbr/lens/deployment'},{label:'Bottleneck sessions'}]
  if(path.startsWith('/vbr/workloads/'))return [...trail,parent('/vbr/protected-data'),{label:'Workload Inspection'}]
  if(path.startsWith('/vbr/sessions/'))return [...trail,parent('/vbr/jobs'),{label:'Session Investigation'}]
  if(path==='/vbr/activity/preparing')return [...trail,parent('/vbr/activity'),{label:'Start restore'}]
  if(path==='/vbr/inventory/entra/add')return [...trail,parent('/vbr/inventory'),parent('/vbr/inventory/entra'),{label:'Add tenant'}]
  if(path==='/vbr/inventory/active-directory/add')return [...trail,parent('/vbr/inventory'),parent('/vbr/inventory/active-directory'),{label:'Add forest'}]
  if(path==='/vbr/jobs/cloud-policies' || path.startsWith('/vbr/jobs/cloud-policies/')) {
    const list='/vbr/jobs/cloud-policies'
    return path===list ? [...trail,parent('/vbr/jobs'),{label:navigationLabels[list]}]
      : [...trail,parent('/vbr/jobs'),parent(list),{label:path===list+'/new' ? 'New policy' : 'Policy details'}]
  }
  if(path.startsWith('/vbr/inventory/register/'))return [...trail,parent('/vbr/inventory'),{label:'Configure inventory source'}]
  if(path.startsWith('/vbr/inventory/platforms/') || path.startsWith('/vbr/inventory/providers/')) {
    const [, , , section, key, action] = path.split('/')
    const label = pluginPlatforms.find(item => item.key === key)?.name ?? 'Platform inventory'
    const items = [...trail, parent('/vbr/inventory')]
    if(section === 'providers' && action === 'setup') {
      return [...items, {label, href:'/vbr/inventory/providers/'+key}, {label:'Appliance setup'}]
    }
    return [...items, {label}]
  }
  if(path==='/vbr/recovery-center/preparing')return [...trail,parent('/vbr/recovery-center'),{label:'Start restore'}]
  if(path.startsWith('/vbr/recovery-center/batches/'))return [...trail,parent('/vbr/recovery-center'),{label:'VM recovery group'}]
  if(path==='/vbr/jobs/profiles' || path==='/vbr/policies')return [...trail,parent('/vbr/jobs'),{label:navigationLabels['/vbr/jobs/profiles']}]
  if(path.startsWith('/analytics/reports/saved-'))return [...trail,parent('/analytics/saved-reports'),{label:'Report Workspace'}]
  if(path.startsWith('/vbr/jobs/create')) {
    const labels:Record<string,string>={'/vbr/jobs/create':'Create Backup Job','/vbr/jobs/create-backup-copy':'Create Backup Copy Job','/vbr/jobs/create-entraid':'Create Microsoft Entra ID Job'}
    if(labels[path])return [...trail,parent('/vbr/jobs'),{label:labels[path]}]
  }
  if(path==='/vbr/jobs/new/proxmox')return [...trail,parent('/vbr/jobs'),{label:'New Proxmox VE backup job'}]
  if(path==='/vbr/infrastructure/proxies/new/proxmox')return [...trail,{label:'Backup Infrastructure'},parent('/vbr/infrastructure/proxies'),{label:'Proxmox VE worker'}]
  const route=Object.keys(navigationLabels).sort((a,b)=>b.length-a.length).find(href=>path===href || path.startsWith(href+'/'))
  if(!route)return []
  if(route==='/vbm/recovery-center' && path!==route) {
    const reference=recoverySessionReference(path.slice(route.length+1))
    return reference ? [...trail,parent(route),{label:'Recovery session',reference}] : []
  }
  if(route.includes('/infrastructure/'))trail.push({label:'Backup Infrastructure'})
  if(route.includes('/inventory/'))trail.push(parent('/vbr/inventory'))
  if(route.includes('/identity/'))trail.push({label:'Identity'})
  trail.push({label:navigationLabels[route],...(path!==route ? {href:route}:{})})
  if(path!==route)trail.push({label:detailLabels[route] || 'Details'})
  return trail
}
