// Open Backup UI v1.6.0
import { Activity, Aperture, BriefcaseBusiness, CalendarDays, Earth, ShieldCheck } from 'lucide-react'

export const azureViews = [
  {id:'overview', href:'/vbazure', title:'Overview', icon:Aperture, detail:'Review protected workloads, policy health and storage.'},
  {id:'atlas', href:'/vbazure/atlas', title:'Object Atlas', icon:CalendarDays, detail:'Explore retained points and individual object sessions by day.'},
  {id:'costs', href:'/vbazure/costs', title:'Backup Cost Predictions', icon:Earth, detail:'Compare estimated costs across regions and policies.'},
  {id:'jobs', href:'/vbazure/jobs', title:'Jobs & Policies', icon:BriefcaseBusiness, detail:'Inspect classic jobs, SLA policies and their latest results.'},
  {id:'objects', href:'/vbazure/objects', title:'Protected Objects', icon:ShieldCheck, detail:'Find snapshots, backups and archives by resource.'},
  {id:'sessions', href:'/vbazure/sessions', title:'Sessions', icon:Activity, detail:'Trace a policy run to its object tasks and log.'},
] as const
export type AzureView = typeof azureViews[number]['id']
