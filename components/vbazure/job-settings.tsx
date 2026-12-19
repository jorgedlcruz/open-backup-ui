'use client'
// Open Backup UI v1.6.0
import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import { Empty, Panel } from '@/components/investigation/shared'
import type { AzureJobDetail } from '@/lib/vbazure/job'
import { InventoryTable } from './inventory-table'
import { bytes, hrefFor, number, Protection, stamp } from './presentation'
import ops from '@/components/operations/operations.module.css'
import azure from './azure.module.css'
import styles from './job.module.css'

export function JobScope({job}:{job:AzureJobDetail}) {
  const {objects,policy} = job
  return <InventoryTable name="policy-scope" title="Protected objects" rows={objects}
    subtitle={'Showing '+objects.length+' of '+policy.objectCount+' policy members. Retained points are linked to this policy over the last 30 UTC days.'}
    placeholder="Search by object, subscription or resource group" search={item=>[item.name,item.region,item.subscription,item.resourceGroup,item.resourceId]}
    fields={[
      {key:'region',label:'Region',values:item=>[item.region]},
      {key:'subscription',label:'Subscription',values:item=>[item.subscription]},
      {key:'group',label:'Resource group',values:item=>[item.resourceGroup]},
    ]}
    columns={[
      {id:'name',label:'Protected object',value:o=>o.name,render:o=><><Link className={azure.titleLink} href={hrefFor('objects',{object:o.id})}>{o.name}</Link>
        <span className={azure.secondary}>{o.type}</span></>},
      {id:'region',label:'Region',value:o=>o.region},
      {id:'subscription',label:'Subscription',value:o=>o.subscription},
      {id:'group',label:'Resource group',value:o=>o.resourceGroup},
      {id:'size',label:'Size (bytes)',value:o=>o.sizeBytes,render:o=>bytes(o.sizeBytes)},
      {id:'points',label:'Retained points',value:o=>o.retained,render:o=><Link className={azure.headerLink}
        href={hrefFor('atlas',{object:o.id,policy:policy.id,days:'30'})}>{number(o.retained)}{!o.complete && ' · Partial'}<ArrowUpRight size={13}/></Link>},
      {id:'last',label:'Latest point (UTC)',value:o=>o.latest,render:o=>stamp(o.latest)},
    ]}/>
}

const state = (value?:boolean) => value==null?'—':value?'Enabled':'Disabled'

export function JobSettings({job}:{job:AzureJobDetail}) {
  const {policy,schedules,destinations} = job
  return <div className={azure.cards}>
    <div className={azure.stack}>
      <Panel title="Schedule and retention" subtitle="Schedule times follow the policy configuration.">
        {schedules.length ? <div className={ops.tableScroll}><table className={ops.table+' '+azure.grid}>
          <thead><tr><th>Protection</th><th>Schedule</th><th>Keep for</th><th>Destination</th></tr></thead>
          <tbody>{schedules.map((s,index)=><tr key={index}>
            <td>{s.kind}<span className={azure.secondary}>{s.cadence}</span></td><td>{s.timing || '—'}</td>
            <td>{s.retention||'—'}</td><td>{s.destination || (s.kind==='Snapshot'?'Azure snapshot':job.storageTemplate||'—')}</td>
          </tr>)}</tbody>
        </table></div> : <Empty>No schedule details reported.</Empty>}
      </Panel>
      {destinations.length>0 && <Panel title="Target repositories" subtitle={job.storageTemplate}>
        <div className={ops.tableScroll}><table className={ops.table+' '+azure.grid}>
          <thead><tr><th>Repository</th><th>Region</th><th>Encryption</th><th>Immutability</th></tr></thead>
          <tbody>{destinations.map((d,i)=><tr key={i}>
            <td>{d.name}<span className={azure.secondary}>{d.scope}</span></td>
            <td>{d.region||'—'}</td><td>{state(d.encryption)}</td><td>{state(d.immutable)}</td>
          </tr>)}</tbody>
        </table></div>
      </Panel>}
    </div>
    <div className={azure.stack}>
      {policy.mode==='SLA' && <Panel title="Current service level" subtitle={policy.templateName}
        action={<Link className={azure.headerLink} href={'/vbazure/sla?'+new URLSearchParams({policy:policy.id})}>SLA Radar <ArrowUpRight size={13}/></Link>}>
        <div className={azure.inset}>
          {job.templateThreshold!=null && <p className={azure.secondary}>Target · {job.templateThreshold}%</p>}
          {policy.sla?.length ? policy.sla.map(item=><div className={azure.record} key={item.kind}>
            <Protection kinds={[item.kind]}/>
            <span className={item.status==='MissedSla'?ops.danger:item.status==='MetSla'?ops.success:ops.neutral}>
              {item.status.replace('Sla',' SLA').replace('NotExecuted','Not executed')}
              {item.percent!=null && ' · '+item.percent.toLocaleString(undefined,{maximumFractionDigits:2})+'%'}
            </span>
          </div>) : <Empty>No current SLA report.</Empty>}
        </div>
      </Panel>}
      <Panel title="Policy configuration" subtitle={policy.description}>
        <dl className={azure.info+' '+styles.facts}>
          <dt>Policy ID</dt><dd>{policy.id}</dd>
          <dt>Selection</dt><dd>{job.selection.replace(/([a-z])([A-Z])/g,'$1 $2')||'—'}</dd>
          <dt>Excluded items</dt><dd>{number(job.exclusions)}</dd>
          <dt>Protected regions</dt><dd>{policy.regions.join(', ')||'—'}</dd>
          {job.properties.map(([key,value])=><div key={key} className="contents"><dt>{key}</dt><dd>{value}</dd></div>)}
        </dl>
      </Panel>
    </div>
  </div>
}
