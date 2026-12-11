'use client'
// Open Backup UI v1.5.0
import {useEffect,useState} from 'react'
import {useSearchParams} from 'next/navigation'
import {ArrowLeft,ArrowRight,RotateCcw} from 'lucide-react'
import {useI18n} from '@/components/providers/i18n-provider'
import {Button} from '@/components/ui/button'
import {Panel,Empty,Loading,Pager} from '@/components/investigation/shared'
import type {ScopedVm,ScopedPoint,VmOperation} from '@/lib/recovery/scoped-vm'
import ops from '@/components/operations/operations.module.css'

const api='/api/console/recovery',center='/vbr/recovery-center'
type Summary={rows:(ScopedVm&{canRecover:boolean})[];total:number;canRecover:boolean}
type Detail={vm:ScopedVm;points:ScopedPoint[];sessionKey:string}
const operationLabels:Record<VmOperation,string>={StartViVMInstantRecovery:'VMware Instant Recovery',StartEntireVmRestore:'Entire VM restore'}

function useRecoveryRead<T>(url:string) {
  const [state,setState]=useState<{url:string;data?:T;error?:string}>({url:''})
  useEffect(()=>{
    if(!url)return
    const controller=new AbortController()
    async function read(){
      const response=await fetch(url,{signal:controller.signal,cache:'no-store'})
      const body=await response.json()
      if(!response.ok)throw new Error(body.error || 'VBR could not confirm recovery availability.')
      if(!controller.signal.aborted)setState({url,data:body as T})
    }
    read().catch(error=>{if(!controller.signal.aborted)setState({url,error:error instanceof Error?error.message:'VBR could not confirm recovery availability.'})})
    return ()=>controller.abort()
  },[url])
  return state.url===url?state:{url}
}

type WorkloadRef={id:string;backupId?:string|null}
export function useVmRecoveryOffers(rows:readonly WorkloadRef[]) {
  const ids=rows.filter(row=>row.backupId).slice(0,25).map(row=>row.id+'|'+row.backupId).join(',')
  const state=useRecoveryRead<{keys:string[]}>(ids?api+'?'+new URLSearchParams({objects:ids}):'')
  return new Set(state.data?.keys || [])
}

export function ScopedRecoveryCenter(){
  const {t}=useI18n(),params=useSearchParams()
  const objectId=params.get('objectId'),backupId=params.get('backupId')
  return <main className={ops.console}>
    <header className={ops.header}><h1>{t('Recovery Center')}</h1></header>
    {objectId&&backupId?<VmReview key={objectId+'|'+backupId} objectId={objectId} backupId={backupId}/>:<VmDirectory/>}
  </main>
}

function VmDirectory() {
  const {t}=useI18n(),[page,setPage]=useState(0)
  const {data,error}=useRecoveryRead<Summary>(api+'?offset='+page*25)
  return <Panel title="Protected workloads">
    {error?<p role="alert" className={ops.notice}>{t(error)}</p>:!data?<Loading/>:!data.canRecover?
      <Empty>{t('This application has no VMware recovery actions at the original location.')} <a href="/vbr/protected-data">{t('Protected Data')}</a></Empty>:
      <>{data.rows.length?<div className={ops.tableScroll}><table className={ops.table}><thead><tr>
        <th>{t('Virtual machine')}</th><th>{t('Recovery actions')}</th></tr></thead><tbody>{data.rows.map(vm=><tr key={vm.id+'|'+vm.backupId}>
          <td>{vm.name}</td><td>{vm.canRecover?<a className="inline-flex items-center gap-1 text-primary" href={center+'?'+new URLSearchParams({objectId:vm.id,backupId:vm.backupId})}>
            {t('Select restore point')}<ArrowRight size={14}/></a>:'—'}</td></tr>)}</tbody></table></div>:<Empty>{t('No matching records')}</Empty>}
        <Pager page={page} size={25} count={data.total} onChange={setPage} label="Virtual machines"/></>}
  </Panel>
}

function VmReview({objectId,backupId}:{objectId:string;backupId:string}) {
  const {t,formatDate}=useI18n()
  const {data,error}=useRecoveryRead<Detail>(api+'?'+new URLSearchParams({objectId,backupId}))
  const [pointId,selectPoint]=useState(''),[operation,selectOperation]=useState<VmOperation>(),[reason,setReason]=useState('')
  const [review,setReview]=useState(false),[requestId,setRequestId]=useState(''),[busy,setBusy]=useState(false)
  const [accepted,setAccepted]=useState(''),[warning,setWarning]=useState(''),[uncertain,setUncertain]=useState(false)
  const point=data?.points.find(p=>p.id===pointId)||data?.points[0]
  const selected=point?.operations.find(op=>op===operation)||point?.operations[0]
  async function submit() {
    if(!data||!point||!selected||!requestId||busy||accepted||uncertain)return
    setBusy(true);setWarning('')
    try{
      const response=await fetch(api,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        sessionKey:data.sessionKey,requestId,objectId,backupId,pointId:point.id,operation:selected,reason,
      })})
      const result=await response.json()
      if(!response.ok){setWarning(result.error);setUncertain(!!result.uncertain||response.status>=500);return}
      if(typeof result.sessionId!=='string')throw new Error()
      setAccepted(result.sessionId)
    }catch{setWarning('VBR did not confirm the recovery session. Check Sessions before trying again.');setUncertain(true)}
    finally{setBusy(false)}
  }
  return <div className="grid gap-4">
    <a href={center} className="inline-flex items-center gap-2 text-primary"><ArrowLeft size={14}/>{t('Recovery Center')}</a>
    <Panel title={data?.vm.name||'Virtual machine'}>
      {error?<p role="alert" className={ops.notice}>{t(error)}</p>:!data?<Loading/>:!point||!selected?<Empty>{t('No eligible restore points')}</Empty>:
      <div className="grid max-w-3xl gap-5 p-5">
        {accepted?<p role="status">{t('Recovery session started')} · <code>{accepted}</code></p>:
        <>
          <label className="grid gap-2">{t('Restore point')}
            <select className="rounded-md border bg-card px-3 py-2" value={point.id} disabled={review} onChange={event=>{selectPoint(event.target.value);selectOperation(undefined)}}>
              {data.points.map(p=><option key={p.id} value={p.id}>{formatDate(p.creationTime,{dateStyle:'medium',timeStyle:'medium'})} · {p.type}</option>)}
            </select></label>
          <label className="grid gap-2">{t('Recovery action')}
            <select className="rounded-md border bg-card px-3 py-2" value={selected} disabled={review} onChange={event=>selectOperation(event.target.value as VmOperation)}>
              {point.operations.map(op=><option key={op} value={op}>{t(operationLabels[op])}</option>)}</select></label>
          <label className="grid gap-2">{t('Reason')}
            <textarea className="rounded-md border p-2" value={reason} maxLength={2048} disabled={review} onChange={event=>setReason(event.target.value)}/></label>
          <p>{t('Recover to the original location with the VM powered off. Existing VMs cannot be overwritten.')}</p>
          {warning&&<p className={ops.notice} role="alert">{t(warning)}</p>}
          <div className="flex gap-2">
            {review?<><Button variant="outline" disabled={busy||uncertain} onClick={()=>setReview(false)}>{t('Back')}</Button>
              <Button disabled={busy||uncertain} onClick={submit}><RotateCcw size={14}/>{t('Start recovery')}</Button></>:
              <Button onClick={()=>{setReview(true);setWarning('');setRequestId(crypto.randomUUID())}}>{t('Review')}<ArrowRight size={14}/></Button>}
          </div>
        </>}
      </div>}
    </Panel>
  </div>
}
