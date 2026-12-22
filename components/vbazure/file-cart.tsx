'use client'
// Open Backup UI v1.6.0
import { azureMessage } from '@/lib/vbazure/recovery-messages'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Download, File, Folder, Loader2, RotateCcw, ShoppingCart, X } from 'lucide-react'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { isBelow, samePath } from '@/lib/restore-points/guest-workspace'
import { useI18n } from '@/components/providers/i18n-provider'
import { Button } from '@/components/ui/button'
import { useAzureFormats } from './presentation'
import styles from './file-cart.module.css'

export type FileItem = {path:string; name:string; type:'File'|'Folder'; size?:number; modified?:string; token?:string}
export type CartItem = FileItem & {token:string}
export const cartLimit=100
type Mode = 'Keep'|'Overwrite'
type Props = {
  source:string;session:string;vm:string;items:CartItem[];downloadFrame:string;downloadOnly:boolean
  setItems:(items:CartItem[])=>void;onBusy:(value:boolean)=>void;onBrowse:()=>void
}
type Selection = {source:string;session:string;items:Pick<CartItem,'path'|'type'|'token'>[]}
type Review = {ticket:string;vm:string;expiresAt:number}
type Progress = {finished:boolean;success:boolean;results:{path:string;status:string}[]}
const restore='/api/vbazure/restore/files/restore'
const download='/api/vbazure/restore/files/download'
const headers={'Content-Type':'application/json'}

// Use VBR's path rules so selecting a parent never schedules a second copy of a child.
function key(path:string) { return path.startsWith('/') ? path : path.replaceAll('/','\\') }
export function cartSelection(cart:CartItem[],item:FileItem) {
  const path=key(item.path)
  const sep=path.startsWith('/') ? '/' : '\\'
  for (const entry of cart) {
    if (samePath(key(entry.path),path,sep)) return 'selected'
    if (entry.type==='Folder' && isBelow(path,key(entry.path),sep)) return 'included'
  }
}
export function toggleItem(cart:CartItem[],item:FileItem) {
  if (!item.token) return cart
  const selected=cartSelection(cart,item)
  const path=key(item.path)
  const sep=path.startsWith('/') ? '/' : '\\'
  if (selected==='selected') return cart.filter(entry=>!samePath(key(entry.path),path,sep))
  if (selected==='included' || cart.length>=cartLimit) return cart
  const keep=item.type==='Folder' ? cart.filter(entry=>!isBelow(key(entry.path),path,sep)) : cart
  return [...keep,{...item,token:item.token}]
}

function cartSummary(items:CartItem[], t:(key:string)=>string, {bytes,number}:Pick<ReturnType<typeof useAzureFormats>,'bytes'|'number'>) {
  const files=items.filter(item=>item.type==='File')
  const folders=items.length-files.length
  const sized=files.filter(item=>item.size!=null)
  const total=sized.reduce((sum,item)=>sum+(item.size ?? 0),0)
  const complete=sized.length===items.length
  const summary=[files.length && t('Files')+' '+number(files.length),
    folders && t('Folders')+' '+number(folders),
    sized.length && (complete?'':'≥ ')+bytes(total)].filter(Boolean).join(' · ')
  return {summary,folders,stream:!complete || total>32*1024*1024}
}

function post<T>(url:string,body:unknown,signal?:AbortSignal) {
  return applicationRequest<T>(url,{method:'POST',headers,body:JSON.stringify(body),signal})
}

async function downloadZip(payload:Selection,stream:boolean,frame:string,signal:AbortSignal) {
  if (stream) {
    // Let the browser write unbounded ZIPs directly to disk, including over a LAN HTTP connection.
    const prepared=await post<{ticket:string;filename:string}>(download,{...payload,prepare:true},signal)
    if (!prepared.ticket) throw Error('Veeam did not prepare this download.')
    const form=document.createElement('form')
    const field=document.createElement('input')
    form.method='post';form.action=download;form.target=frame
    field.type='hidden';field.name='ticket';field.value=prepared.ticket
    form.append(field);document.body.append(form)
    try { form.submit() } finally { form.remove() }
    return prepared.filename
  }
  const response=await fetch(download,{method:'POST',headers,body:JSON.stringify(payload),signal,
    credentials:'same-origin',cache:'no-store',redirect:'error'})
  if (!response.ok || !/^application\/zip(?:;|$)/i.test(response.headers.get('content-type') || '')) {
    const error=await response.json().catch(()=>null)
    throw Error(typeof error?.error==='string' ? error.error : 'Could not download a recovery ZIP. Refresh the session and check the selection.')
  }
  const blob=await response.blob()
  if (!blob.size) throw Error('The recovery ZIP was empty.')
  const disposition=response.headers.get('content-disposition') || ''
  const filename=/filename="?([^";]*\.zip)"?/i.exec(disposition)?.[1]?.replace(/[\\/]/g,'-') || 'recovered-files.zip'
  const link=document.createElement('a')
  const url=URL.createObjectURL(blob)
  link.href=url;link.download=filename
  document.body.append(link)
  try { link.click() } finally { link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000) }
  return filename
}

export function AzureFileCart({source,session,vm,items,setItems,onBusy,onBrowse,downloadFrame,downloadOnly=true}:Props) {
  const { bytes, number } = useAzureFormats()
  const { t } = useI18n()
  const [mode,setMode]=useState<Mode>('Keep')
  const [showReview,setShowReview]=useState(false)
  const reviewing=showReview && !downloadOnly
  const [review,setReview]=useState<Review>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [downloadName,setDownloadName]=useState('')
  const [taskId,setTaskId]=useState('')
  const [progress,setProgress]=useState<Progress>()
  const [uncertain,setUncertain]=useState(false)
  const lock=useRef(false)
  const transfer=useRef<AbortController|undefined>(undefined)
  const title=useRef<HTMLHeadingElement>(null)
  const {summary,folders,stream}=cartSummary(items,t,{number,bytes})
  const selection=useMemo(()=>({source,session,items:items.map(({path,type,token})=>({path,type,token}))}),[source,session,items])
  const canSubmit=reviewing && !!review?.ticket && !!vm && review.vm===vm && !busy && !taskId && !uncertain
  const edit=!reviewing && !taskId && !uncertain

  useEffect(()=>()=>transfer.current?.abort(),[])
  useEffect(()=>{title.current?.focus({preventScroll:true})},[reviewing,taskId])
  useEffect(()=>{
    if (!reviewing || taskId || uncertain) return
    const control=new AbortController()
    let expiry:ReturnType<typeof setTimeout>
    post<Review>(restore,{...selection,step:'review',mode},control.signal).then(result=>{
      if (control.signal.aborted) return
      if (!vm || result.vm!==vm) throw Error('The VM changed. Reopen this recovery session.')
      setReview(result)
      expiry=setTimeout(()=>{
        setReview(undefined);setError('Review expired. Return to the cart and review the selection again.')
      },Math.max(0,result.expiresAt-Date.now()))
    }).catch(err=>{if (!control.signal.aborted) setError(err.message)})
    return ()=>{control.abort();clearTimeout(expiry)}
  },[reviewing,taskId,uncertain,selection,mode,vm])

  useEffect(()=>{
    if (!taskId) return
    const control=new AbortController()
    let timer:ReturnType<typeof setTimeout>
    async function poll() {
      try {
        const status=await post<Progress>(restore,{source,session,step:'status',taskId},control.signal)
        if (control.signal.aborted) return
        setProgress(status);setError('')
        if (status.finished) {
          onBusy(false);setBusy(false)
          if (status.success) setItems([])
          return
        }
      } catch (err) {
        if (control.signal.aborted) return
        setError((err as Error).message)
      }
      timer=setTimeout(poll,4000)
    }
    void poll()
    return ()=>{control.abort();clearTimeout(timer)}
  },[session,source,taskId,onBusy,setItems])

  function reset(next:boolean,policy:Mode='Keep') {
    setMode(policy);setShowReview(next);setReview(undefined);setError('');setDownloadName('')
  }
  function block(value:boolean) {
    lock.current=value;setBusy(value);onBusy(value)
  }
  async function save() {
    if (!edit || lock.current || !items.length) return
    block(true);setError('');setDownloadName('')
    const control=new AbortController()
    transfer.current=control
    try {setDownloadName(await downloadZip(selection,stream,downloadFrame,control.signal))}
    catch (err) {if (!control.signal.aborted) setError((err as Error).message)}
    finally {transfer.current=undefined;block(false)}
  }
  async function submit() {
    if (!canSubmit || !review || lock.current || !items.length) return
    block(true);setError('')
    try {
      const result=await post<{taskId:string}>(restore,{...selection,mode,step:'submit',ticket:review.ticket})
      if (!result.taskId) throw Error('No restore task ID returned.')
      setTaskId(result.taskId)
    } catch(err) {
      if (err instanceof ApplicationRequestError && err.uncertain===false) {
        block(false);reset(false);setError(err.message)
      } else {
        setUncertain(true)
        setError('Veeam did not confirm the outcome. Check the recovery session log before closing this session or starting another restore.')
      }
    }
  }

  const heading=uncertain ? t('Recovery status unconfirmed')
    : taskId ? progress?.finished ? progress.success ? t('Restore completed') : t('Review restore results')
      : t('Restoring to {name}',{name:vm})
    : reviewing ? t('Review restore to {name}',{name:vm}) : t('Recovery cart')
  return <section className={styles.cart} aria-label={t('Recovery cart')}>
    <div className={styles.heading}>
      <div><h2 ref={title} tabIndex={-1}>{edit ? <ShoppingCart/> : progress?.success ? <Check/> : <RotateCcw/>}{heading}</h2>
        <p aria-live="polite">{taskId ? t('File restore task')+' · '+taskId : summary || t('Select files or folders to add them to the cart.')}</p></div>
      {edit && items.length>0 && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={()=>{setItems([]);reset(false)}}>{t('Remove all')}</Button>}
    </div>
    {!taskId && !!items.length && <>
      <ul className={styles.items}>
        {items.map(item=><li key={item.path}>
          {item.type==='Folder'?<Folder/>:<File/>}
          <bdi>{item.path}</bdi>
          <small>{item.type==='Folder'?t('Folder'):bytes(item.size)}</small>
          {edit && <Button variant="ghost" size="icon-sm" aria-label={t('Remove {name}',{name:item.path})} disabled={busy}
            onClick={()=>{setItems(items.filter(entry=>entry.path!==item.path));reset(false)}}><X/></Button>}
        </li>)}
      </ul>
      {!!folders && <p className={styles.note}>{t('Selected folders include all their contents. The size shown covers individually selected files only.')}</p>}
    </>}
    {reviewing && !taskId && !uncertain && <div className={styles.review}>
      <fieldset className={styles.choices} disabled={busy}>
        <legend>{t('When a file exists at the original location')}</legend>
        {(['Keep','Overwrite'] as const).map(policy=><label key={policy}>
          <input type="radio" name="file-conflict" checked={mode===policy} onChange={()=>reset(true,policy)}/>
          <span><strong>{policy==='Keep'?t('Keep both copies'):t('Overwrite existing files')}</strong>
            <small>{policy==='Keep'?t('Preserve existing files and recover separate copies.'):t('Replace matching files and folders with the versions from the backup.')}</small></span>
        </label>)}
      </fieldset>
      {mode==='Overwrite' && <p className={styles.warning} role="alert"><AlertTriangle/>{t('Changes since this backup may be permanently lost.')}</p>}
      {!review && !error && <p role="status">{t('Verifying the selected items…')}</p>}
      {review && <p className={styles.note}>{t('This review expires at {time} UTC.',{time:new Date(review.expiresAt).toISOString().slice(11,16)})}</p>}
    </div>}
    {progress && <ul className={styles.items}>{progress.results.map(result=><li key={result.path}>
      <bdi>{result.path}</bdi><strong>{t(result.status)}</strong>
    </li>)}</ul>}
    {error && <p className={styles.error} role="alert">{azureMessage(t, error)}{taskId && !progress?.finished && ' '+t('Checking task status again…')}</p>}
    {downloadName && <p className={styles.note} role="status">{t('Download requested')} · <bdi>{downloadName}</bdi>. {t('Wait for your browser to finish saving before closing the session.')}</p>}
    {!uncertain && <footer className={styles.footer}>
      {edit ? <>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onBrowse}><ArrowLeft/>{t('Continue browsing')}</Button>
        {!!items.length && <div>
          <Button variant={downloadOnly?'default':'outline'} size="sm" disabled={busy} onClick={save}>{busy?<Loader2 className="animate-spin"/>:<Download/>}{busy?t('Preparing ZIP…'):t('Save ZIP')}</Button>
          {!downloadOnly && <Button size="sm" disabled={busy || !vm} onClick={()=>reset(true)}>{t('Restore to original location')}<ArrowRight/></Button>}
        </div>}
      </> : taskId ? progress?.finished ? <Button size="sm" variant="outline" onClick={onBrowse}>{t('Continue browsing')}</Button>
        : <span role="status"><Loader2 className="animate-spin"/>{t('Waiting for Veeam to complete the restore…')}</span>
      : <>
        <Button variant="ghost" size="sm" disabled={busy} onClick={()=>reset(false)}><ArrowLeft/>{t('Back to cart')}</Button>
        <Button variant={mode==='Overwrite'?'destructive':'default'} size="sm" disabled={!canSubmit} onClick={submit}>
          {busy?<Loader2 className="animate-spin"/>:<RotateCcw/>}{busy?t('Submitting…'):mode==='Keep'?t('Start restore'):t('Restore and overwrite')}</Button>
      </>}
    </footer>}
  </section>
}
