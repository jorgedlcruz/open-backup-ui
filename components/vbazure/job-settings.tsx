'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { useI18n } from '@/components/providers/i18n-provider'
import { ArrowUpRight } from 'lucide-react'
import { Empty, Panel } from '@/components/investigation/shared'
import type { AzureJobDetail } from '@/lib/vbazure/job'
import { InventoryTable } from './inventory-table'
import { hrefFor, Protection, useAzureFormats } from './presentation'
import ops from '@/components/operations/operations.module.css'
import azure from './azure.module.css'
import styles from './job.module.css'

export function JobScope({job}:{job:AzureJobDetail}) {
  const { bytes, number, stamp } = useAzureFormats()
  const { t } = useI18n()
  const {objects,policy} = job
  return <InventoryTable name="policy-scope" title={t('Protected objects')} rows={objects}
    subtitle={number(objects.length)+' / '+number(policy.objectCount)+' · '+t('Last 30 days')+' · UTC'}
    placeholder={t('Search by object, subscription or resource group')} search={item=>[item.name,item.region,item.subscription,item.resourceGroup,item.resourceId]}
    fields={[
      {key:'region',label:t('Region'),values:item=>[item.region]},
      {key:'subscription',label:t('Subscription'),values:item=>[item.subscription]},
      {key:'group',label:t('Resource group'),values:item=>[item.resourceGroup]},
    ]}
    columns={[
      {id:'name',label:t('Protected object'),value:o=>o.name,render:o=><><Link className={azure.titleLink} href={hrefFor('objects',{object:o.id})}>{o.name}</Link>
        <span className={azure.secondary}>{t(o.type)}</span></>},
      {id:'region',label:t('Region'),value:o=>o.region},
      {id:'subscription',label:t('Subscription'),value:o=>o.subscription},
      {id:'group',label:t('Resource group'),value:o=>o.resourceGroup},
      {id:'size',label:t('Size (bytes)'),value:o=>o.sizeBytes,render:o=>bytes(o.sizeBytes)},
      {id:'points',label:t('Retained points'),value:o=>o.retained,render:o=><Link className={azure.headerLink}
        href={hrefFor('atlas',{object:o.id,policy:policy.id,days:'30'})}>{number(o.retained)}{!o.complete && ' · '+t('Partial')}<ArrowUpRight size={13}/></Link>},
      {id:'last',label:t('Latest point (UTC)'),value:o=>o.latest,render:o=>stamp(o.latest)},
    ]}/>
}

const state = (value?:boolean) => value==null?'—':value?'Enabled':'Disabled'

export function JobSettings({job}:{job:AzureJobDetail}) {
  const { number } = useAzureFormats()
  const { t, locale } = useI18n()
  const {policy,schedules,destinations} = job
  // Only the normalized schedule fields contain these tokens. Leave repository and policy names as supplied.
  function scheduleLabel(value:string) {
    if (!value || locale==='en') return value || '—'
    const months = ['January','February','March','April','May','June','July','August','September','October','November','December']
    const part = (text:string):string => {
      const interval = /^(Every )?(\d+) (minute|hour|day|week|month|year|snapshot)s?$/.exec(text)
      if (interval) {
        const [,every,n,unit] = interval
        const duration = unit==='snapshot' ? n+' '+t(n==='1'?'Snapshot':'Snapshots')
          : Number(n).toLocaleString(locale,{style:'unit',unit,unitDisplay:'long'})
        return every ? t('Every {interval}',{interval:duration}) : duration
      }
      const repeated = /^(\d+) runs per hour$/.exec(text)
      if (repeated) return t('{count} runs per hour',{count:repeated[1]})
      if (/^Day \d+$/.test(text)) return t('Day {horizon}',{horizon:text.slice(4)})
      const month = months.indexOf(text)
      if (month>=0) return new Date(Date.UTC(2024,month,1)).toLocaleDateString(locale,{month:'long',timeZone:'UTC'})
      if (/^(First|Second|Third|Fourth|Last) \w+$/.test(text)) return text.split(' ').map(word=>t(word)).join(' ')
      return t(text==='EveryDay'?'Every day':text==='SelectedDays'?'Selected days':text)
    }
    return value.split(' · ').map(section=>section.split(', ').map(part).join(', ')).join(' · ')
  }
  return <div className={azure.cards}>
    <div className={azure.stack}>
      <Panel title={t('Schedule and retention')}>
        {schedules.length ? <div className={ops.tableScroll}><table className={ops.table+' '+azure.grid}>
          <thead><tr><th>{t('Protection')}</th><th>{t('Schedule')}</th><th>{t('Keep for')}</th><th>{t('Destination')}</th></tr></thead>
          <tbody>{schedules.map((s,index)=><tr key={index}>
            <td>{t(s.kind)}<span className={azure.secondary}>{t(s.cadence)}</span></td><td>{scheduleLabel(s.timing)}</td>
            <td>{scheduleLabel(s.retention)}</td><td>{s.destination || (s.kind==='Snapshot'?t('Azure snapshot'):job.storageTemplate||'—')}</td>
          </tr>)}</tbody>
        </table></div> : <Empty>{t('No schedule details reported.')}</Empty>}
      </Panel>
      {destinations.length>0 && <Panel title={t('Target repositories')} subtitle={job.storageTemplate}>
        <div className={ops.tableScroll}><table className={ops.table+' '+azure.grid}>
          <thead><tr><th>{t('Repository')}</th><th>{t('Region')}</th><th>{t('Encryption')}</th><th>{t('Immutability')}</th></tr></thead>
          <tbody>{destinations.map((d,i)=><tr key={i}>
            <td>{d.name}<span className={azure.secondary}>{d.scope.split(' · ').map((part,i)=>!i || part==='Default' ? t(part) : part).join(' · ')}</span></td>
            <td>{d.region||'—'}</td><td>{t(state(d.encryption))}</td><td>{t(state(d.immutable))}</td>
          </tr>)}</tbody>
        </table></div>
      </Panel>}
    </div>
    <div className={azure.stack}>
      {policy.mode==='SLA' && <Panel title={t('Current service level')} subtitle={policy.templateName}
        action={<Link className={azure.headerLink} href={'/vbazure/sla?'+new URLSearchParams({policy:policy.id})}>{t('SLA Radar')} <ArrowUpRight size={13}/></Link>}>
        <div className={azure.inset}>
          {job.templateThreshold!=null && <p className={azure.secondary}>{t('Target')} · {job.templateThreshold}%</p>}
          {policy.sla?.length ? policy.sla.map(item=><div className={azure.record} key={item.kind}>
            <Protection kinds={[item.kind]}/>
            <span className={item.status==='MissedSla'?ops.danger:item.status==='MetSla'?ops.success:ops.neutral}>
              {t(item.status.replace('Sla',' SLA').replace('NotExecuted','Not executed'))}
              {item.percent!=null && ' · '+item.percent.toLocaleString(locale,{maximumFractionDigits:2})+'%'}
            </span>
          </div>) : <Empty>{t('No current SLA report.')}</Empty>}
        </div>
      </Panel>}
      <Panel title={t('Policy configuration')} subtitle={policy.description}>
        <dl className={azure.info+' '+styles.facts}>
          <dt>{t('Policy ID')}</dt><dd>{policy.id}</dd>
          <dt>{t('Selection')}</dt><dd>{job.selection==='SelectedItems' ? t('Selected items') : job.selection==='AllItems' ? t('All items') : t(job.selection.replace(/([a-z])([A-Z])/g,'$1 $2')||'—')}</dd>
          <dt>{t('Excluded items')}</dt><dd>{number(job.exclusions)}</dd>
          <dt>{t('Protected regions')}</dt><dd>{policy.regions.join(', ')||'—'}</dd>
          {job.properties.map(([key,value])=><div key={key} className="contents"><dt>{t(key)}</dt><dd>{t(value)}</dd></div>)}
        </dl>
      </Panel>
    </div>
  </div>
}
