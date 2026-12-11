'use client'
// Open Backup UI v1.5.0
import { useEffect,useState } from 'react'
import Link from 'next/link'
import { FlaskConical,Plus,Server } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { Panel,Empty,Loading } from '@/components/investigation/shared'
import { Button } from '@/components/ui/button'
import { applicationRequest,ApplicationRequestError } from '@/lib/api/application-request'
import { proxiesHref,workerEndpoint,workerHref } from './proxmox-worker-test'
import ops from '@/components/operations/operations.module.css'

type Inventory={sourceKey:string;workers:{id:string;name:string;hostName?:string;status?:string}[]}
type State={revision:number;data?:Inventory;error?:string;unavailable?:boolean}

export function ProxmoxWorkerInventory({revision}:{revision:number}) {
  const {t}=useI18n()
  const [state,setState]=useState<State>()
  useEffect(()=>{
    const controller=new AbortController()
    applicationRequest<Inventory>(workerEndpoint+'?list=1',{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted) setState({revision,data})
    }).catch(error=>{
      if(!controller.signal.aborted) setState({revision,error:error instanceof Error?error.message:'Worker inventory is unavailable.',
        unavailable:error instanceof ApplicationRequestError && [403,409].includes(error.status)})
    })
    return ()=>controller.abort()
  },[revision])
  const current=state?.revision===revision?state:undefined
  const data=current?.data
  return <Panel title="Proxmox VE workers" action={data && <Button variant="outline" size="sm" asChild>
    <Link href={proxiesHref+'/new/proxmox'}><Plus size={14}/>{t('Add worker')}</Link></Button>}>
    {!current ? <Loading>{t('Loading worker inventory…')}</Loading>
      : !data ? <p className="px-4 py-3 text-sm text-muted-foreground" role={current.unavailable?'status':'alert'}>{t(current.error || 'Worker inventory is unavailable.')}</p>
      : !data.workers.length ? <Empty>{t('No Proxmox VE workers are configured on this source.')}</Empty>
      : <div className="overflow-x-auto"><table className={ops.table}><thead><tr>
        <th>{t('Worker')}</th><th>{t('Host')}</th><th>{t('Status')}</th><th><span className="sr-only">{t('Actions')}</span></th>
      </tr></thead><tbody>{data.workers.map(worker=><tr key={worker.id}>
        <td><span className="inline-flex items-center gap-2"><Server size={15} aria-hidden="true"/>{worker.name}</span></td>
        <td>{worker.hostName||'—'}</td><td>{worker.status?t(worker.status):t('Not reported')}</td>
        <td className="text-right"><Button size="sm" variant="outline" asChild><Link href={workerHref(data.sourceKey,worker.id)}>
          <FlaskConical size={14}/>{t('Test worker')}<span className="sr-only"> · {worker.name}</span></Link></Button></td>
      </tr>)}</tbody></table></div>}
  </Panel>
}
