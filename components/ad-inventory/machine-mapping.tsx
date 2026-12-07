'use client'
// Open Backup UI v1.4.0
import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Monitor, Search } from 'lucide-react'
import { Field } from '@/components/job-builder/policy-editors'
import { useI18n } from '@/components/providers/i18n-provider'
import type { Discovery } from '@/lib/ad-inventory/model'
import styles from '@/components/job-builder/builder.module.css'

type Controller = Discovery['domainControllers'][number]
type Machine = {platform:string; type:string; name:string; objectId:string; hostName:string; urn?:string}
type Props = {sourceKey:string; controllers:Controller[]; onMap:(id:string, mapping:Controller['mapping'])=>void}

export function MachineMapping({sourceKey,controllers,onMap}:Props) {
  const {t} = useI18n()
  const [chosen,choose] = useState(''), [platform,setPlatform] = useState('VSphere'), [name,setName] = useState('')
  const [term,search] = useState(''), [skip,setSkip] = useState(0), [attempt,retry] = useState(0)
  const [error,setError] = useState(''), [busy,setBusy] = useState(false)
  const [rows,setRows] = useState<Machine[]>([]), [next,setNext] = useState<number|null>(null)
  const dc = controllers.find(c=>c.dcObjectGuid===chosen)
  const controllerId = dc?.dcObjectGuid
  function resetResults() {
    search(''); setRows([]); setNext(null); setSkip(0); setError(''); setBusy(false)
  }
  function runSearch() {
    const trimmed = name.trim()
    if(!trimmed) return
    setSkip(0); search(trimmed); retry(n=>n+1)
  }
  useEffect(()=>{
    if(!controllerId || !term) return
    const request = new AbortController()
    setBusy(true); setError(''); setRows([]); setNext(null)
    const query = new URLSearchParams({view:'machines',sourceKey,platform,name:term,skip:String(skip)})
    fetch('/api/vbr/ad-inventory?'+query,{signal:request.signal,cache:'no-store'}).then(async response=>{
      const result = await response.json()
      if(!response.ok) throw new Error(result.error||'Inventory search failed.')
      if(!request.signal.aborted) {setRows(result.machines); setNext(result.nextSkip)}
    }).catch(err=>{if(!request.signal.aborted) setError(err.message)}).finally(()=>{if(!request.signal.aborted) setBusy(false)})
    return ()=>request.abort()
  },[controllerId,term,platform,skip,sourceKey,attempt])
  return <details className={styles.selectedList}>
    <summary>{t('Map a controller to a virtual machine')}</summary>
    <div className="mt-4">
      <Field label={t('Domain controller')}><select value={controllerId || ''} onChange={e=>{choose(e.target.value);resetResults()}}>
        <option value="">{t('Select a controller')}</option>{controllers.map(c=><option key={c.dcObjectGuid} value={c.dcObjectGuid}>{c.fqdn}</option>)}
      </select></Field>
      {dc && <>
        <div className={styles.fields}>
          <Field label={t('Platform')}><select value={platform} onChange={e=>{setPlatform(e.target.value);setSkip(0)}}>
            <option value="VSphere">VMware vSphere</option><option value="HyperV">Microsoft Hyper-V</option>
          </select></Field>
          <Field label={t('Virtual machine name')}><input maxLength={200} value={name} onChange={e=>setName(e.target.value)}
            onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();runSearch()}}}/></Field>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.button} disabled={!name.trim() || busy} onClick={runSearch}><Search size={14}/>{t('Search')}</button>
          {dc.mapping && <button type="button" className={styles.link} onClick={()=>onMap(chosen,undefined)}>{t('Clear mapping')}</button>}
        </div>
        {error ? <p role="alert" className={styles.error}>{t(error)}</p> : busy ? <p role="status" className={styles.muted}>{t('Loading…')}</p> : term && <>
          {rows.length ? <ul className="my-3">{rows.map(m=><li key={JSON.stringify([m.hostName,m.objectId])}>
            <button type="button" className={styles.repository+' w-full text-left'} onClick={()=>{onMap(chosen,{machine:m,type:'Manual'});resetResults()}}>
              <Monitor size={16}/><span><strong>{m.name}</strong><small className="block text-muted-foreground">{m.hostName}</small></span>
            </button>
          </li>)}</ul> : <p role="status" className={styles.muted}>{t('No matching virtual machines.')}</p>}
          {(skip>0 || next!==null) && <div className={styles.actions}>
            <button type="button" className={styles.button} disabled={!skip} onClick={()=>setSkip(Math.max(0,skip-50))}><ChevronLeft size={14}/>{t('Previous')}</button>
            <button type="button" className={styles.button} disabled={next===null} onClick={()=>{if(next!==null)setSkip(next)}}>{t('Next')}<ChevronRight size={14}/></button>
          </div>}
        </>}
      </>}
    </div>
  </details>
}
