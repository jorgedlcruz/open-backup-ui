// Open Backup UI v1.4.0
import {cookies} from 'next/headers'
import {notFound,redirect} from 'next/navigation'
import {requireConsoleApplication,ConsoleAuthError} from '@/lib/server/console-session'
import {ConsoleShell} from '@/components/vbr-console/console-shell'
import {ScopedPulse} from '@/components/vbr-console/scoped-pulse'
import {ScopedRecords,ScopedWorkloads} from '@/components/vbr-console/scoped-tables'
import {OperationsConsole} from '@/components/operations/operations-console'
import {ScopedRecoveryCenter} from '@/components/recovery-center/scoped-recovery'
import {ConsoleSourceSettings} from '@/components/data-sources/console-source-settings'
import type {JobFilter} from '@/lib/operations/model'
import {getRequestI18n} from '@/lib/i18n/server'

export const dynamic='force-dynamic'
const titles={pulse:'Protection Pulse',history:'Session history',lens:'Protection Lens',operations:'Job Operations',capacity:'Capacity Watch',jobs:'Jobs & Policies',
  sessions:'Sessions',workloads:'Protected Data',recovery:'Recovery Center',settings:'Data Sources'}
type Props={params:Promise<{view:string}>;searchParams:Promise<{filter?:string}>}
export async function generateMetadata({params}:Props){
  const {view}=await params,{t}=await getRequestI18n()
  return {title:(Object.hasOwn(titles,view)?t(titles[view as keyof typeof titles]):'Open Backup UI')+' | Open Backup UI'}
}
export default async function ApplicationConsolePage({params,searchParams}:Props){
  const {view}=await params
  if(!Object.hasOwn(titles,view))notFound()
  const session=await requireConsoleApplication(await cookies()).catch(error=>{
    if(error instanceof ConsoleAuthError)redirect('/connect')
    throw error
  })
  const {identity}=session,filter=(await searchParams).filter
  const jobFilter=typeof filter==='string'&&['attention','running','success','failed','warning','disabled','all'].includes(filter)?filter as JobFilter:'attention'
  return <ConsoleShell view={view} account={identity.clientId} source={identity.source} expiresAt={identity.expiresAt}>
    {view==='pulse'||view==='history'?<ScopedPulse historyPage={view==='history'}/>:
      view==='recovery'?<ScopedRecoveryCenter/>:view==='settings'?<ConsoleSourceSettings/>:view==='workloads'?<ScopedWorkloads/>:
      view==='jobs'||view==='sessions'?<ScopedRecords resource={view}/>:
      <OperationsConsole applicationSession view={view==='operations'||view==='capacity'?view:'overview'} initialFilter={jobFilter}/>}
  </ConsoleShell>
}
