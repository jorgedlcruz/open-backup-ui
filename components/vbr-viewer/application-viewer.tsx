'use client'
// Open Backup UI v1.5.0
import { useEffect,useState, type FormEvent } from 'react'
import { ArrowLeft,ArrowRight,Database,KeyRound,LogOut,ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { applicationRequest,ApplicationRequestError } from '@/lib/api/application-request'
import { pageSize,viewerResources,type ViewerIdentity,type ViewerPage,type ViewerResource } from '@/lib/vbr-viewer/model'
import { useI18n } from '@/components/providers/i18n-provider'

const resources = Object.keys(viewerResources) as ViewerResource[]
const panel='rounded-xl border bg-card text-card-foreground shadow-sm'
const textError=(error:unknown)=>error instanceof Error?error.message:'The request failed.'

export function ApplicationViewer() {
  const {t}=useI18n()
  const [identity,setIdentity]=useState<ViewerIdentity|null>(null),[checking,setChecking]=useState(true)
  const [id,setId]=useState(''),[secret,setSecret]=useState(''),[connecting,setConnecting]=useState(false)
  const [resource,setResource]=useState<ViewerResource>('jobs'),[offset,setOffset]=useState(0)
  const [page,setPage]=useState<ViewerPage|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    applicationRequest<{identity:ViewerIdentity|null}>('/api/vbr-viewer/session',{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setIdentity(value.identity)})
      .catch(cause=>{if(!controller.signal.aborted)setError(textError(cause))})
      .finally(()=>{if(!controller.signal.aborted)setChecking(false)})
    return ()=>controller.abort()
  },[])
  useEffect(()=>{
    if(!identity)return
    const controller=new AbortController()
    setPage(null);setError('');setBusy(true)
    applicationRequest<ViewerPage>('/api/vbr-viewer/records?'+new URLSearchParams({resource,offset:String(offset)}),{signal:controller.signal})
      .then(records=>{if(!controller.signal.aborted)setPage(records)})
      .catch(cause=>{
        if(controller.signal.aborted)return
        setError(textError(cause))
        if(cause instanceof ApplicationRequestError&&cause.status===401)setIdentity(null)
      }).finally(()=>{if(!controller.signal.aborted)setBusy(false)})
    return ()=>controller.abort()
  },[identity,resource,offset])
  useEffect(()=>{
    if(!identity)return
    const timer=setTimeout(()=>{setIdentity(null);setPage(null);setError(t('The application connection expired. Connect again.'))},Math.max(0,identity.expiresAt-Date.now()))
    return ()=>clearTimeout(timer)
  },[identity,t])
  async function connect(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    if(connecting)return
    setConnecting(true);setError('')
    try{
      const body=JSON.stringify({clientId:id.trim(),clientSecret:secret})
      setSecret('')
      const result=await applicationRequest<{identity:ViewerIdentity}>('/api/vbr-viewer/session',{method:'POST',headers:{'Content-Type':'application/json'},body})
      setOffset(0);setResource('jobs');setIdentity(result.identity)
    }catch(cause){setError(textError(cause))}finally{setConnecting(false)}
  }
  async function disconnect(){
    try{await applicationRequest('/api/vbr-viewer/session',{method:'DELETE'});setIdentity(null);setPage(null);setError('')}
    catch(cause){setError(textError(cause))}
  }
  const date=(value:string|number)=>{const at=new Date(value);return Number.isFinite(at.getTime())?at.toLocaleString(): '—'}
  return <main className="mx-auto min-h-screen max-w-6xl px-5 py-8 sm:px-8">
    <header className="mb-8 flex flex-wrap items-start justify-between gap-4 border-b pb-6">
      <div><p className="mb-2 flex items-center gap-2 text-sm text-muted-foreground"><Database size={17}/>Open Backup UI</p>
        <h1 className="text-3xl font-semibold tracking-tight">{t('VBR application viewer')}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{identity?identity.source:t('Read backup data with a registered VBR application.')}</p></div>
      {identity&&<Button variant="outline" onClick={disconnect}><LogOut size={15}/>{t('Disconnect')}</Button>}
    </header>
    {checking?<p role="status">{t('Loading…')}</p>:!identity?
      <form onSubmit={connect} className={panel+' mx-auto grid max-w-lg gap-4 p-6'}>
        <h2 className="flex items-center gap-2 text-lg font-semibold"><KeyRound size={18}/>{t('Connect application')}</h2>
        <label className="grid gap-2 text-sm">{t('Client ID')}<Input required value={id} maxLength={256} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={e=>setId(e.target.value)}/></label>
        <label className="grid gap-2 text-sm">{t('Client secret')}<Input required type="password" value={secret} maxLength={4096} autoComplete="off" onChange={e=>setSecret(e.target.value)}/></label>
        {error&&<p role="alert" className="text-sm text-destructive">{t(error)}</p>}
        <Button disabled={!id.trim()||!secret||connecting}>{t(connecting?'Connecting…':'Connect application')}</Button>
      </form>:<>
      <section className="mb-5 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <span className="flex items-center gap-2"><ShieldCheck size={17} className="text-primary"/>{t('Application access')} · <span className="break-all">{identity.clientId}</span></span>
        <span>{t('Expires')} · {date(identity.expiresAt)}</span>
      </section>
      <section className={panel}>
        <nav aria-label={t('Backup data')} className="flex flex-wrap gap-1 border-b p-3">
          {resources.map(key=><Button key={key} size="sm" variant={key===resource?'secondary':'ghost'} aria-pressed={key===resource} onClick={()=>{if(key!==resource){setPage(null);setOffset(0);setResource(key)}}}>{t(viewerResources[key].label)}</Button>)}
        </nav>
        <div className="p-5"><h2 className="mb-4 text-lg font-semibold">{t(viewerResources[resource].label)}</h2>
          {resource==='points'&&<p className="mb-4 text-sm text-muted-foreground">{t('This viewer lists restore points. An authorized operator can start a restore from Recovery Center.')}</p>}
          {busy?<p role="status" className="py-6 text-sm">{t('Loading…')}</p>:error?<p role="alert" className="py-6 text-sm">{t(error)}</p>:page&&<>
            <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b text-muted-foreground"><tr>
              {[t('Name'),t('Type'),...(resource==='backups'?[]:[resource==='workloads'?t('Platform'):resource==='points'?t('Malware status'):t('Status')]),resource==='workloads'?t('Restore points'):resource==='jobs'?t('Last run'):t('Created')].map(title=><th scope="col" key={title} className="px-2 py-3">{title}</th>)}
            </tr></thead><tbody>{page.rows.map((row,index)=><tr key={row.id||index} className="border-b last:border-0">
              <td className="px-2 py-3 font-medium">{row.name||'—'}</td><td className="px-2 py-3">{row.type||'—'}</td>
              {resource!=='backups'&&<td className="px-2 py-3">{(resource==='workloads'?row.platform:row.status)||'—'}</td>}<td className="whitespace-nowrap px-2 py-3">{resource==='workloads'?row.points??'—':date(row.date)}</td>
            </tr>)}</tbody></table></div>
            {!page.rows.length&&<p className="py-5 text-sm text-muted-foreground">{t('VBR returned no records for this application.')}</p>}
            <div className="mt-4 flex items-center justify-between gap-2 border-t pt-4 text-sm">
              <span>{page.rows.length?offset+1+'–'+(offset+page.rows.length)+' / '+page.total:page.total}</span>
              <div className="flex gap-2"><Button variant="outline" size="sm" aria-label={t('Previous page')} disabled={offset===0} onClick={()=>setOffset(offset-pageSize)}><ArrowLeft size={16}/></Button>
              <Button variant="outline" size="sm" aria-label={t('Next page')} disabled={!page.rows.length||offset+pageSize>=page.total} onClick={()=>setOffset(offset+pageSize)}><ArrowRight size={16}/></Button></div>
            </div></>}
        </div>
      </section>
    </>}
  </main>
}
