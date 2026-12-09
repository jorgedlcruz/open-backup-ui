'use client'
// Open Backup UI v1.5.0
import {RefreshCw} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {useI18n} from '@/components/providers/i18n-provider'
import {JobsNeedingAttention} from '@/components/overview/jobs-needing-attention'
import {ProtectionActivity} from '@/components/overview/protection-activity'
import {WorkloadCoverage} from '@/components/overview/workload-coverage'
import {PulseFilterBar} from '@/components/overview/pulse-filter-bar'
import {usePulseQuery} from '@/components/overview/pulse-query'
import {readPulseFilters,matchesPulseCategory,pulseSectionForCategory} from '@/lib/overview/pulse-filters'
import {parseHistoryQuery,type HistoryDays} from '@/lib/overview/history'
import {summarizeHistory} from '@/lib/overview/summary'
import type {ScopedDashboard} from '@/lib/vbr-console/dashboard'
import {useConsoleRead} from './use-console-read'
import {HistoryTable} from './scoped-tables'
import {Loading,Panel} from '@/components/investigation/shared'
import ops from '@/components/operations/operations.module.css'
import styles from '@/components/overview/overview.module.css'

export function ScopedPulse({historyPage=false}:{historyPage?:boolean}) {
  const {t,formatDate}=useI18n(),{query,update}=usePulseQuery()
  const {days,mode}=parseHistoryQuery(new URLSearchParams(query)) || {days:14 as HistoryDays,mode:'jobs' as const}
  const {data,refresh,error,loading}=useConsoleRead<ScopedDashboard>('/api/console/dashboard?'+new URLSearchParams({days:String(days),mode}))
  const hasIaas=!!data?.inventory.groups.some(g=>pulseSectionForCategory('vbr',g.id)==='iaas')
  const filters=readPulseFilters(query,['vbr'],hasIaas)
  const rows=(data?.history.rows || []).filter(row=>matchesPulseCategory(filters,'vbr',row.category))
  const history=data?.history
  const summary=summarizeHistory({...history,rows,available:history?.available ?? false,complete:history?.complete ?? false,warnings:history?.warnings || []},mode)
  const status=!summary.available?'unavailable':summary.complete?'available':'partial'
  return <main className={ops.console+' '+styles.pulseConsole}>
    <header className={styles.header}><div><h1>{t(historyPage?'Session history':'Protection Pulse')}</h1>
      {history?.asOf&&<p><strong>VBR</strong> · {t('Last updated')} {formatDate(history.asOf,{dateStyle:'medium',timeStyle:'short'})}</p>}</div>
      <Button variant="outline" size="sm" onClick={refresh} disabled={loading}><RefreshCw size={15}/>{t('Refresh')}</Button></header>
    <PulseFilterBar configured={['vbr']} filters={filters} days={days} mode={mode} onChange={update} hasIaas={hasIaas}/>
    {error&&<p role="alert" className={ops.notice}>{t(error)}</p>}
    {historyPage ? <Panel title={mode==='jobs'?'Job sessions':'Object tasks'}>{loading ? <Loading/> : data && <HistoryTable rows={rows} day={query.get('day')} outcome={query.get('outcome')} record={query.get('record')}/>}</Panel>:
      <ProtectionActivity filters={filters} days={days} mode={mode} coverage={<WorkloadCoverage filters={filters} days={days} mode={mode}
        groups={data?.inventory.groups || []} sources={[{platform:'vbr',status:loading?'loading':!data?.inventoryAvailable?'unavailable':data.inventory.complete?'ready':'partial',message:data?.inventory.message}]}
        loading={loading} hasIaas={hasIaas} group={query.get('workloadGroup')} onGroupChange={workloadGroup=>update({workloadGroup})}/>}
        historyRows={rows} history={{...summary,sourceAvailability:{vbr:status},loading,pendingSources:loading?['vbr']:[],throughDay:history?.asOf?.slice(0,10)}}
        attention={mode==='jobs' && <JobsNeedingAttention sources={[{platform:'vbr',jobHistory:{value:history ? summary:undefined,
          pending:loading,error}}]}/>} missedPoints={null}/>}
  </main>
}
