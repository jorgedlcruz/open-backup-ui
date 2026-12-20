// Open Backup UI v1.6.0
import { Activity, Aperture, BriefcaseBusiness, CalendarDays, ChartNoAxesCombined, Earth, Radar, RotateCcw, Server, ShieldCheck } from 'lucide-react'

export const azureViews = [
  {id:'overview', href:'/vbazure', title:'Overview', icon:Aperture, detail:'Review protected workloads, policy health and storage.'},
  {id:'atlas', href:'/vbazure/atlas', title:'Object Atlas', icon:CalendarDays, detail:'Explore retained points and individual object sessions by day.'},
  {id:'sla', href:'/vbazure/sla', title:'SLA Radar', icon:Radar, detail:'Find missed service levels and inspect policy compliance.'},
  {id:'costs', href:'/vbazure/costs', title:'Backup Cost Predictions', icon:Earth, detail:'Compare estimated costs across regions and policies.'},
  {id:'explorer', href:'/vbazure/cost-explorer', title:'Cost Explorer', icon:ChartNoAxesCombined, detail:'Track daily predictions by region and policy.'},
  {id:'workers', href:'/vbazure/workers', title:'Worker Insights', icon:Server, detail:'Review worker capacity and processing delays.'},
  {id:'jobs', href:'/vbazure/jobs', title:'Jobs & Policies', icon:BriefcaseBusiness, detail:'Inspect classic jobs, SLA policies and their latest results.'},
  {id:'objects', href:'/vbazure/objects', title:'Protected Data', icon:ShieldCheck, detail:'Explore restore points and recover a protected resource.'},
  {id:'recovery', href:'/vbazure/recovery-center', title:'Recovery Center', icon:RotateCcw, detail:'Track restores, browse mounted files and compare VM placements.'},
  {id:'sessions', href:'/vbazure/sessions', title:'Sessions', icon:Activity, detail:'Trace a policy run to its object tasks and log.'},
] as const
export type AzureView = typeof azureViews[number]['id']
