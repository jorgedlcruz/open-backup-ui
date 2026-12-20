'use client'
// Open Backup UI v1.6.0
import { useCallback, useId, useRef, useState } from 'react'
import { ArrowUp, ChevronLeft, ChevronRight, CircleStop, File, Folder, FolderOpen, HardDrive, Loader2, RefreshCw, ShoppingCart } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { SearchBox, useEvidence } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import { cn } from '@/lib/utils'
import { bytes, number } from './presentation'
import { AzureFileCart, cartLimit, cartSelection, toggleItem, type CartItem, type FileItem } from './file-cart'
import ops from '@/components/operations/operations.module.css'
import styles from './file-browser.module.css'

type Session = {source:string; session:string}
type Props = Session & {vm:string; transferring:boolean; onBusy:(busy:boolean)=>void}
type FolderLocation = {name:string; path:string; offset:number}
type Page = {items:FileItem[]; offset:number; limit:number; total?:number; hasMore:boolean; downloadOnly:boolean}
const route = '/api/vbazure/restore/files'
const headers = {'Content-Type':'application/json'}

export function CloseFileSession({source,session,transferring,onStopRequested}:Session & {
  transferring:boolean; onStopRequested:()=>void
}) {
  const [confirm,setConfirm] = useState(false)
  const [closing,setClosing] = useState(false)
  const [error,setError] = useState('')
  const lock = useRef(false)

  async function closeSession() {
    if (lock.current || transferring) return
    lock.current = true
    setClosing(true)
    setError('')
    try {
      await applicationRequest(route,{method:'POST',headers,body:JSON.stringify({action:'stop',source,session})})
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close the file recovery session.')
      lock.current = false
      setClosing(false)
      return
    }
    onStopRequested()
  }

  return <AlertDialog open={confirm} onOpenChange={open=>{
    if (!closing) {setConfirm(open);setError('')}
  }}>
    <AlertDialogTrigger asChild>
      <Button variant="outline" size="sm" disabled={transferring}><CircleStop/>Close session</Button>
    </AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Close this file recovery session?</AlertDialogTitle>
        <AlertDialogDescription>Veeam will stop the recovery helper and clear your cart. Wait for downloads to finish before closing.</AlertDialogDescription>
      </AlertDialogHeader>
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={closing}>Cancel</AlertDialogCancel>
        <AlertDialogAction disabled={closing || transferring} onClick={event=>{event.preventDefault();void closeSession()}}>
          {closing ? <><Loader2 className="motion-safe:animate-spin"/>Closing…</> : 'Close session'}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}

export function AzureFileBrowser({source,session,vm,transferring,onBusy}:Props) {
  const [items,setItems] = useState<CartItem[]>([])
  const [downloadOnly,setDownloadOnly] = useState<boolean>()
  const [open,setOpen] = useState(false)
  const cartId=useId()
  const downloadFrame=useId()
  const browseButton=useRef<HTMLButtonElement>(null)
  return <section className={styles.browser} aria-label="File browser">
    <header className={cn(ops.panelHeading,styles.heading)}>
      <div className={styles.navigation}>
        <Button ref={browseButton} variant="ghost" size="sm" aria-pressed={!open} disabled={transferring}
          onClick={()=>setOpen(false)}><FolderOpen/>Browse files</Button>
        <Button variant="ghost" size="sm" aria-expanded={open} aria-controls={cartId} disabled={transferring}
          onClick={()=>setOpen(true)}><ShoppingCart/>Recovery cart<span className={styles.count} aria-live="polite">{number(items.length)}</span></Button>
      </div>
      {downloadOnly !== undefined && <span className={styles.mode}>{downloadOnly ? 'Download only' : 'Original location'}</span>}
    </header>
    <div hidden={open}><Explorer source={source} session={session} cart={items} onMode={setDownloadOnly}
      toggle={item=>setItems(previous=>toggleItem(previous,item))}/></div>
    <div id={cartId} hidden={!open}>
      {open && <AzureFileCart source={source} session={session} vm={vm} downloadOnly={downloadOnly !== false}
        items={items} setItems={setItems} downloadFrame={downloadFrame}
        onBusy={onBusy} onBrowse={()=>{setOpen(false);browseButton.current?.focus()}}/>}
    </div>
    <iframe title="Recovery ZIP download" name={downloadFrame} hidden/>
  </section>
}

function Explorer({source,session,cart,toggle,onMode}:Session & {
  cart:CartItem[]; toggle:(item:FileItem)=>void; onMode:(downloadOnly:boolean)=>void
}) {
  // Keep the appliance paths intact and remember the page we left in each parent.
  const [trail,setTrail] = useState<FolderLocation[]>([{name:'Guest file system',path:'',offset:0}])
  const [query,setQuery] = useState('')
  const [revision,setRevision] = useState(0)
  const current = trail[trail.length-1]
  const {path,offset} = current
  const load = useCallback(async(signal:AbortSignal)=>{
    const page=await applicationRequest<Page>(route,{
      method:'POST',headers,signal,body:JSON.stringify({action:'browse',source,session,path,offset}),
    })
    if (!signal.aborted) onMode(page.downloadOnly !== false)
    return page
  },[source,session,path,offset,onMode])
  const {data,error,loading} = useEvidence(load,revision)

  function navigate(next:FolderLocation[]) {
    setTrail(next)
    setQuery('')
  }
  function page(next:number) {
    navigate([...trail.slice(0,-1),{...current,offset:next}])
  }
  const needle = query.trim().toLowerCase()
  const rows = data?.items.filter(item=>item.name.toLowerCase().includes(needle)) ?? []
  const end = data ? data.offset + data.items.length : 0
  const full=cart.length>=cartLimit
  return <>
    <div className={styles.toolbar}>
      <Button variant="ghost" size="icon-sm" aria-label="Up one folder" title="Up one folder"
        disabled={trail.length===1} onClick={()=>navigate(trail.slice(0,-1))}><ArrowUp/></Button>
      <nav className={styles.crumbs} aria-label="Guest folder path">
        {trail.map((crumb,index)=><span key={index}>
          {index>0 && <ChevronRight size={13}/>}
          <button type="button" aria-current={index===trail.length-1?'location':undefined} title={crumb.name}
            disabled={index===trail.length-1} onClick={()=>navigate(trail.slice(0,index+1))}>
            {!index && <HardDrive size={15}/>}<bdi>{crumb.name}</bdi>
          </button>
        </span>)}
      </nav>
      <SearchBox label="Search this page" value={query} onChange={setQuery}/>
      <Button variant="outline" size="icon-sm" aria-label="Refresh folder" title="Refresh folder"
        disabled={loading} onClick={()=>setRevision(v=>v+1)}><RefreshCw/></Button>
    </div>
    {loading ? <div className={ops.empty} role="status"><Loader2 className="animate-spin" size={20}/>Reading folder…</div>
      : error ? <div className={ops.empty} role="alert">{error}
        <Button variant="outline" size="sm" onClick={()=>setRevision(v=>v+1)}>Try again</Button>
      </div>
      : data && <>
        {rows.length ? <div className={cn(ops.tableScroll,styles.scroll)}>
          <table className={cn(ops.table,styles.files)} aria-label="Files and folders">
            <thead><tr><th scope="col">Name</th><th scope="col">Modified (UTC)</th><th scope="col">Size</th></tr></thead>
            <tbody>{rows.map(item=>{
              const selection=cartSelection(cart,item)
              const disabled=!item.token || selection==='included' || (full && !selection)
              const volume=!item.token && item.type==='Folder' && trail.length===1
              const title=!item.token ? 'Selection unavailable' : selection==='included' ? 'Included through a selected folder' : selection==='selected'
                ? 'Remove from recovery cart' : full ? 'Cart limit reached' : 'Add to recovery cart'
              return <tr key={item.path} data-selected={!!selection}>
              <td><div className={styles.entry}>
                {!volume ? <input type="checkbox" title={title} aria-label={title+' · '+item.name}
                  checked={!!selection} disabled={disabled} onChange={()=>toggle(item)}/> : <HardDrive size={16} aria-label="Volume"/>}
                {item.type==='Folder' ?
                <button type="button" className={styles.item} title={item.name}
                  onClick={()=>navigate([...trail,{path:item.path,name:item.name,offset:0}])}>
                  {!volume && <Folder size={16}/>}<bdi>{item.name}</bdi>
                </button> :
                <button type="button" className={styles.item} disabled={disabled} aria-pressed={!!selection}
                  title={item.name} onClick={()=>toggle(item)}><File size={16}/><bdi>{item.name}</bdi></button>}
              </div>
              </td>
              <td>{item.modified ? <time dateTime={item.modified}>{item.modified.slice(0,16).replace('T',' ')}</time> : '—'}</td>
              <td>{item.type==='File' ? bytes(item.size) : '—'}</td>
            </tr>})}</tbody>
          </table>
        </div> : <div className={ops.empty} role="status"><FolderOpen size={20}/>
          {needle ? <>No matches on this page.<Button size="sm" variant="ghost" onClick={()=>setQuery('')}>Clear search</Button></>
            : offset ? 'No more items on this page.' : 'This folder is empty.'}
        </div>}
        <footer className={cn(ops.pagination,styles.pager)}>
          <span aria-live="polite">{needle ? number(rows.length)+' matched on this page' :
            data.items.length ? number(data.offset+1)+'–'+number(end)+(data.total == null ? '' : ' of '+number(data.total)) : '0 items'}
            {full && ' · Cart limit reached ('+cartLimit+')'}</span>
          <div>
            <Button variant="ghost" size="icon-sm" aria-label="Previous page" disabled={!offset}
              onClick={()=>page(Math.max(0,offset-data.limit))}><ChevronLeft/></Button>
            <Button variant="ghost" size="icon-sm" aria-label="Next page" disabled={!data.hasMore || !data.items.length}
              onClick={()=>page(end)}><ChevronRight/></Button>
          </div>
        </footer>
      </>}
  </>
}
