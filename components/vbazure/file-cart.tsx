'use client'
// Open Backup UI v1.6.0
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Download, File, Folder, Loader2, RotateCcw, ShoppingCart, X } from 'lucide-react'
import { applicationRequest, ApplicationRequestError } from '@/lib/api/application-request'
import { isBelow, samePath } from '@/lib/restore-points/guest-workspace'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { bytes, number } from './presentation'
import styles from './file-cart.module.css'

export type FileItem = {path:string; name:string; type:'File'|'Folder'; size?:number; modified?:string; token?:string}
export type CartItem = FileItem & {token:string}
export const cartLimit=100
type Mode = 'Keep'|'Overwrite'
type Props = {
  source:string;session:string;vm:string;items:CartItem[];downloadFrame:string
  setItems:(items:CartItem[])=>void;onBusy:(value:boolean)=>void;onBrowse:()=>void
}
type Selection = {source:string;session:string;items:Pick<CartItem,'path'|'type'|'token'>[]}
type Review = {ticket:string;confirmation:string;expiresAt:number}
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

export function cartSummary(items:CartItem[]) {
  const files=items.filter(item=>item.type==='File')
  const folders=items.length-files.length
  const sized=files.filter(item=>item.size!=null)
  const total=sized.reduce((sum,item)=>sum+(item.size ?? 0),0)
  const complete=sized.length===items.length
  const summary=[files.length && number(files.length)+(files.length===1?' file':' files'),
    folders && number(folders)+(folders===1?' folder':' folders'),
    sized.length && (complete?'':'At least ')+bytes(total)].filter(Boolean).join(' · ')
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

export function AzureFileCart({source,session,vm,items,setItems,onBusy,onBrowse,downloadFrame}:Props) {
  const [mode,setMode]=useState<Mode>('Keep')
  const [reviewing,setReviewing]=useState(false)
  const [review,setReview]=useState<Review>()
  const [typed,setTyped]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [downloadName,setDownloadName]=useState('')
  const [taskId,setTaskId]=useState('')
  const [progress,setProgress]=useState<Progress>()
  const [uncertain,setUncertain]=useState(false)
  const lock=useRef(false)
  const transfer=useRef<AbortController|undefined>(undefined)
  const title=useRef<HTMLHeadingElement>(null)
  const {summary,folders,stream}=cartSummary(items)
  const selection=useMemo(()=>({source,session,items:items.map(({path,type,token})=>({path,type,token}))}),[source,session,items])
  const canSubmit=!!review && !!vm && review.confirmation===vm && typed===vm && confirmed && !busy && !taskId && !uncertain
  const edit=!reviewing && !taskId && !uncertain

  useEffect(()=>()=>transfer.current?.abort(),[])
  useEffect(()=>{title.current?.focus({preventScroll:true})},[reviewing,taskId])
  useEffect(()=>{
    if (!reviewing || taskId || uncertain) return
    const control=new AbortController()
    let expiry:ReturnType<typeof setTimeout>
    post<Review>(restore,{...selection,step:'review',mode},control.signal).then(result=>{
      if (control.signal.aborted) return
      if (!vm || result.confirmation!==vm) throw Error('The VM changed. Reopen this recovery session.')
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
        setError((err as Error).message+' Checking task status again…')
      }
      timer=setTimeout(poll,4000)
    }
    void poll()
    return ()=>{control.abort();clearTimeout(timer)}
  },[session,source,taskId,onBusy,setItems])

  function reset(next:boolean,policy:Mode='Keep') {
    setMode(policy);setReviewing(next);setReview(undefined);setTyped('');setConfirmed(false);setError('');setDownloadName('')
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
      const result=await post<{taskId:string}>(restore,{...selection,mode,step:'submit',ticket:review.ticket,confirmation:typed,confirmed:true})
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

  const heading=uncertain ? 'Restore status unconfirmed' : taskId ? progress?.finished ? progress.success ? 'Restore completed' : 'Review restore results'
    : 'Restoring to '+vm : reviewing ? 'Review restore to '+vm : 'Recovery cart'
  return <section className={styles.cart} aria-label="Recovery cart">
    <div className={styles.heading}>
      <div><h2 ref={title} tabIndex={-1}>{edit ? <ShoppingCart/> : progress?.success ? <Check/> : <RotateCcw/>}{heading}</h2>
        <p aria-live="polite">{taskId ? 'Task · '+taskId : summary || 'Select files or folders to add them to the cart.'}</p></div>
      {edit && items.length>0 && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={()=>{setItems([]);reset(false)}}>Clear cart</Button>}
    </div>
    {!taskId && !!items.length && <>
      <ul className={styles.items}>
        {items.map(item=><li key={item.path}>
          {item.type==='Folder'?<Folder/>:<File/>}
          <bdi>{item.path}</bdi>
          <small>{item.type==='Folder'?'Folder':bytes(item.size)}</small>
          {edit && <Button variant="ghost" size="icon-sm" aria-label={'Remove '+item.path} disabled={busy}
            onClick={()=>{setItems(items.filter(entry=>entry.path!==item.path));reset(false)}}><X/></Button>}
        </li>)}
      </ul>
      {!!folders && <p className={styles.note}>Selected folders include all their contents. The size shown covers individually selected files only.</p>}
    </>}
    {reviewing && !taskId && !uncertain && <div className={styles.review}>
      <fieldset className={styles.choices} disabled={busy}>
        <legend>When a file exists at the original location</legend>
        {(['Keep','Overwrite'] as const).map(policy=><label key={policy}>
          <input type="radio" name="file-conflict" checked={mode===policy} onChange={()=>reset(true,policy)}/>
          <span><strong>{policy==='Keep'?'Keep both copies':'Overwrite existing files'}</strong>
            <small>{policy==='Keep'?'Preserve existing files and recover separate copies.':'Replace matching files with their backed-up versions.'}</small></span>
        </label>)}
      </fieldset>
      {mode==='Overwrite' && <p className={styles.warning} role="alert"><AlertTriangle/>Changes since this backup may be permanently lost.</p>}
      {!review && !error && <p role="status">Verifying the selected items…</p>}
      {review && <><label className={styles.field}>Type <strong><bdi>{vm}</bdi></strong> to confirm
        <Input value={typed} disabled={busy} autoComplete="off" spellCheck={false} onChange={event=>setTyped(event.target.value)}/>
      </label>
      <label className={styles.check}><input type="checkbox" disabled={busy} checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>
        <span>I understand this writes to the original VM{mode==='Overwrite'?' and overwrites matching files':''}.</span>
      </label></>}
    </div>}
    {progress && <ul className={styles.items}>{progress.results.map(result=><li key={result.path}>
      <bdi>{result.path}</bdi><strong>{result.status}</strong>
    </li>)}</ul>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {downloadName && <p className={styles.note} role="status">Download requested · {downloadName}. Wait for your browser to finish saving before closing the session.</p>}
    {!uncertain && <footer className={styles.footer}>
      {edit ? <>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onBrowse}><ArrowLeft/>Continue browsing</Button>
        {!!items.length && <div>
          <Button variant="outline" size="sm" disabled={busy} onClick={save}>{busy?<Loader2 className="animate-spin"/>:<Download/>}{busy?'Preparing ZIP…':'Download ZIP'}</Button>
          <Button size="sm" disabled={busy || !vm} onClick={()=>reset(true)}>Restore to original location<ArrowRight/></Button>
        </div>}
      </> : taskId ? progress?.finished ? <Button size="sm" variant="outline" onClick={onBrowse}>Continue browsing</Button>
        : <span role="status"><Loader2 className="animate-spin"/>Waiting for Veeam to complete the restore…</span>
      : <>
        <Button variant="ghost" size="sm" disabled={busy} onClick={()=>reset(false)}><ArrowLeft/>Back to cart</Button>
        <Button variant={mode==='Overwrite'?'destructive':'default'} size="sm" disabled={!canSubmit} onClick={submit}>
          {busy?<Loader2 className="animate-spin"/>:<RotateCcw/>}{busy?'Submitting…':mode==='Keep'?'Start restore':'Restore and overwrite'}</Button>
      </>}
    </footer>}
  </section>
}
