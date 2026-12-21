// Open Backup UI v1.6.0
import { Activity, Aperture, BriefcaseBusiness, CalendarDays, Earth, FileCheck2, Radar, RotateCcw, Server, ShieldCheck } from 'lucide-react'

export const azureLenses = [
  {id:'overview', href:'/vbazure/overview', title:'Overview', icon:Aperture, detail:'Review protected workloads, policy health and storage.'},
  {id:'atlas', href:'/vbazure/atlas', title:'Object Atlas', icon:CalendarDays, detail:'Explore retained points and individual object sessions by day.'},
  {id:'sla', href:'/vbazure/sla', title:'SLA Radar', icon:Radar, detail:'Find missed service levels and inspect policy compliance.'},
  {id:'readiness', href:'/vbazure/recovery-readiness', title:'Recovery Readiness', icon:FileCheck2, detail:'Check point age, corruption and archive retrieval needs.'},
  {id:'costs', href:'/vbazure/cost-atlas', title:'Cost Atlas', icon:Earth, detail:'Map backup estimates and track changes by region and policy.'},
  {id:'workers', href:'/vbazure/workers', title:'Worker Insights', icon:Server, detail:'Review worker capacity and processing delays.'},
] as const
export type AzureLens = typeof azureLenses[number]['id']
export const azureLensCookie = 'azure_lens_default'

export function isAzureLens(value: unknown): value is AzureLens {
  return azureLenses.some(lens => lens.id === value)
}
export function defaultAzureLens(value: unknown): AzureLens {
  return isAzureLens(value) ? value : 'overview'
}
export function azureLensHref(value: unknown) {
  const id = defaultAzureLens(value)
  return azureLenses.find(lens => lens.id === id)!.href
}

export const azureWorkspaces = [
  {id:'jobs', href:'/vbazure/jobs', title:'Jobs & Policies', icon:BriefcaseBusiness, detail:'Inspect classic jobs, SLA policies and their latest results.'},
  {id:'objects', href:'/vbazure/objects', title:'Protected Data', icon:ShieldCheck, detail:'Explore restore points and recover a protected resource.'},
  {id:'recovery', href:'/vbazure/recovery-center', title:'Recovery Center', icon:RotateCcw, detail:'Track restores, browse mounted files and compare VM placements.'},
  {id:'sessions', href:'/vbazure/sessions', title:'Sessions', icon:Activity, detail:'Trace a policy run to its object tasks and log.'},
] as const

export const azureViews = [...azureLenses, ...azureWorkspaces] as const

export const azureJobSections = [
  {id:'jobs', href:'/vbazure/jobs', title:'All policies'},
  {id:'storage-profiles', href:'/vbazure/jobs/storage-profiles', title:'Storage profiles'},
  {id:'slas', href:'/vbazure/jobs/slas', title:'SLAs'},
  {id:'network', href:'/vbazure/jobs/network', title:'Virtual network'},
] as const

export type AzureView = typeof azureViews[number]['id'] | typeof azureJobSections[number]['id']
