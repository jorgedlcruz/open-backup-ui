'use client'
// Open Backup UI v1.6.0
import { useCallback, useRef, useState } from 'react'
import { ArrowUp, ChevronLeft, ChevronRight, CircleStop, File, Folder, FolderOpen, HardDrive, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SearchBox, useEvidence } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import { cn } from '@/lib/utils'
import { bytes, number } from './presentation'
import ops from '@/components/operations/operations.module.css'
import styles from './file-browser.module.css'

type Session = {source:string; session:string}
type Props = Session & {ready:boolean; stopping:boolean; onStopRequested:()=>void}
type FolderLocation = {name:string; path:string; offset:number}
type Item = {path:string; name:string; type:'File'|'Folder'; size?:number; modified?:string}
type Page = {items:Item[]; offset:number; limit:number; total?:number; hasMore:boolean; portalOnly?:boolean}
const route = '/api/vbazure/restore/files'
const headers = {'Content-Type':'application/json'}

export function AzureFileBrowser(props:Props) {
  return <SessionBrowser key={JSON.stringify([props.source,props.session])} {...props}/>
}

function SessionBrowser({source,session,ready,stopping,onStopRequested}:Props) {
  const [confirm,setConfirm] = useState(false)
  const [closing,setClosing] = useState(false)
  const [error,setError] = useState('')
  const lock = useRef(false)
  const busy = closing || stopping

  async function closeSession() {
    if (lock.current || stopping) return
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

  return <section className={cn(ops.panel,styles.browser)} aria-label="File browser">
    <header className={cn(ops.panelHeading,styles.heading)}>
      <div><FolderOpen size={18}/><h2>File browser</h2><span>Browse only</span></div>
      {!busy && !confirm && <Button variant="outline" size="sm" onClick={()=>setConfirm(true)}>
        <CircleStop/>Close session
      </Button>}
    </header>
    {!busy && confirm && <div className={styles.confirm} role="group" aria-label="Confirm session closure">
      <div><strong>Close this file recovery session?</strong>
        <p>Veeam will stop the recovery helper. Files on the VM and in the backup will stay unchanged.</p>
        {error && <p role="alert">{error}</p>}
      </div>
      <Button variant="ghost" size="sm" onClick={()=>{setConfirm(false);setError('')}}>Cancel</Button>
      <Button size="sm" onClick={closeSession}>Close session</Button>
    </div>}
    {busy || !ready ? <div className={ops.empty} role="status"><Loader2 className="animate-spin" size={20}/>
      {busy ? 'Closing the file recovery session…' : 'Waiting for Veeam to mount the restore point…'}
    </div> : <Explorer source={source} session={session}/>}
  </section>
}

function Explorer({source,session}:Session) {
  // Keep the appliance paths intact and remember the page we left in each parent.
  const [trail,setTrail] = useState<FolderLocation[]>([{name:'Guest file system',path:'',offset:0}])
  const [query,setQuery] = useState('')
  const [revision,setRevision] = useState(0)
  const current = trail[trail.length-1]
  const {path,offset} = current
  const load = useCallback((signal:AbortSignal)=>applicationRequest<Page>(route,{
    method:'POST',headers,signal,body:JSON.stringify({action:'browse',source,session,path,offset}),
  }),[source,session,path,offset])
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
  if (data?.portalOnly && !loading && !error) return <div className={ops.empty} role="status">
    <p>This download-only session uses the Veeam portal below. To browse here, close this session and choose Original location with a service account.</p>
  </div>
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
            <tbody>{rows.map(item=><tr key={item.path}>
              <td>{item.type==='Folder' ?
                <button type="button" className={styles.item} title={item.name}
                  onClick={()=>navigate([...trail,{path:item.path,name:item.name,offset:0}])}>
                  <Folder size={16}/><bdi>{item.name}</bdi>
                </button> :
                <span className={styles.item} title={item.name}><File size={16}/><bdi>{item.name}</bdi></span>}
              </td>
              <td>{item.modified ? <time dateTime={item.modified}>{item.modified.slice(0,16).replace('T',' ')}</time> : '—'}</td>
              <td>{item.type==='File' ? bytes(item.size) : '—'}</td>
            </tr>)}</tbody>
          </table>
        </div> : <div className={ops.empty} role="status"><FolderOpen size={20}/>
          {needle ? <>No matches on this page.<Button size="sm" variant="ghost" onClick={()=>setQuery('')}>Clear search</Button></>
            : offset ? 'No more items on this page.' : 'This folder is empty.'}
        </div>}
        <footer className={cn(ops.pagination,styles.pager)}>
          <span aria-live="polite">{needle ? number(rows.length)+' matched on this page' :
            data.items.length ? number(data.offset+1)+'–'+number(end)+(data.total == null ? '' : ' of '+number(data.total)) : '0 items'}</span>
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
