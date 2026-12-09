'use client'
// Open Backup UI v1.5.0
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, Blocks, MoreHorizontal, Plus, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator,DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { FilterSelect } from '@/components/operations/filter-facet'
import { FilterFields } from '@/components/operations/filter-fields'
import { FilterWorkspace } from '@/components/operations/filter-workspace'
import { SortableGrid } from '@/components/ui/sortable-grid'
import { Empty,Loading,Pager,Panel,SearchBox } from '@/components/investigation/shared'
import { useI18n } from '@/components/providers/i18n-provider'
import type { RegistrationList } from '@/lib/identity/applications'
import { observeJobSourceChanges } from '@/lib/job-builder/source-change'
import { ApplicationForm,flowLabel,type ApplicationFlow } from './applications-form'
import { IdentityTabs } from './applications-tabs'
import { OperatorAccess } from './applications-access'
import { applicationsRequest, needsOperator } from './applications-request'
import ops from '@/components/operations/operations.module.css'
import styles from './applications.module.css'

type Source=Pick<RegistrationList,'sourceKey'|'sourceName'>
export function ApplicationsConsole() {
  const [sourceVersion,changeSource]=useState(0)
  useEffect(()=>observeJobSourceChanges(()=>changeSource(v=>v+1)),[])
  return <ApplicationSettings key={sourceVersion}/>
}

function ApplicationSettings() {
  const {t,formatDate,formatNumber}=useI18n()
  const [revision,refresh]=useState(0),[source,setSource]=useState<Source|null>(null),[data,setData]=useState<RegistrationList|null>(null)
  const [loading,setLoading]=useState(true),[error,setError]=useState(''),[signIn,setSignIn]=useState(false)
  const [flow,setFlow]=useState<ApplicationFlow|null>(null),[notice,setNotice]=useState('')
  const [search,setSearch]=useState(''),[role,setRole]=useState(''),[page,setPage]=useState(0)
  useEffect(()=>{
    const controller=new AbortController(),signal=controller.signal
    setLoading(true);setError('');setSignIn(false);setData(null);setSource(null)
    async function read(){
      const selected=await applicationsRequest<Source>('?view=source',signal)
      if(signal.aborted)return
      setSource(selected)
      const result=await applicationsRequest<RegistrationList>('?'+new URLSearchParams({sourceKey:selected.sourceKey}),signal)
      if(signal.aborted)return
      if(result.sourceKey!==selected.sourceKey)throw new Error('The VBR source changed. Reopen this page.')
      setData(result)
    }
    read().catch(cause=>{if(!signal.aborted){setError(cause instanceof Error ? cause.message : 'The VBR server could not be reached.');setSignIn(needsOperator(cause))}})
      .finally(()=>{if(!signal.aborted)setLoading(false)})
    return ()=>controller.abort()
  },[revision])
  function leave(message?:string,id?:string){
    setFlow(null);setNotice(message || '');setSearch(id || '');setRole('');setPage(0);refresh(value=>value+1)
  }
  const term=search.toLocaleLowerCase().trim(),rows=(data?.applications || []).filter(item=>
    (!role || item.roles.some(r=>r.id===role)) && (!term || [item.name,item.id,item.clientId,item.owner,item.description,...item.roles.map(r=>r.name)]
      .some(text=>text?.toLocaleLowerCase().includes(term))))
  const size=10,current=Math.min(page,Math.max(0,Math.ceil(rows.length/size)-1))
  return <main className={ops.console+' ph-no-capture'} data-ph-no-capture>
    <header className={ops.header}><div><h1>{t(flow ? flowLabel(flow) : 'Applications')}</h1>
      <p>{flow ? source?.sourceName : t('Manage application access to the VBR REST API.')}</p></div>
      {!flow && <div className={styles.actions}><Button asChild variant="outline" size="sm"><Link href="/vbr-viewer">{t('VBR viewer')}<ArrowUpRight size={14}/></Link></Button>
        <Button size="sm" variant="outline" disabled={loading} onClick={()=>{setNotice('');refresh(v=>v+1)}}><RefreshCw size={14}/>{t('Refresh')}</Button>
        <Button size="sm" disabled={!data || !data.roles.length || loading} onClick={()=>{setNotice('');setFlow({action:'create'})}}><Plus size={14}/>{t('New application')}</Button>
      </div>}</header>
    {!flow && <div className={ops.toolbar}><IdentityTabs selected="applications"/><span className={styles.hint}>{source?.sourceName}</span></div>}
    {flow && data ? <ApplicationForm flow={flow} data={data} onClose={leave}/> : <>
      {notice && <p role="status" className={ops.notice}>{t(notice)}</p>}
      {error && <p role="alert" className={ops.notice}>{t(error)}</p>}
      {source && signIn && <OperatorAccess {...source} onAuthorized={()=>refresh(v=>v+1)}/>}
      {loading ? <Loading/> : data && <Panel title="Registered applications" action={<span className={ops.smallTag}>{t('{count} matching',{count:formatNumber(rows.length)})}</span>}>
        <FilterWorkspace label="Filters" activeCount={Number(!!role)+Number(!!term)}
          search={<SearchBox label="Search applications" value={search} onChange={v=>{setSearch(v);setPage(0)}}/>}
          filters={<FilterFields><FilterSelect label="Role" value={role} onValueChange={v=>{setRole(v);setPage(0)}}>
            <option value="">{t('All')}</option>{data.roles.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</FilterSelect></FilterFields>}
          onClear={()=>{setSearch('');setRole('');setPage(0)}}>
          {rows.length ? <div className={ops.tableScroll}><SortableGrid rows={rows} onSortChange={()=>setPage(0)} columns={[
            {id:'name',value:r=>r.name},{id:'clientId',value:r=>r.clientId},{id:'roles',value:r=>r.roles.map(role=>role.name).join(', ')},
            {id:'owner',value:r=>r.owner},{id:'expiry',kind:'date',value:r=>r.secretDetails?.expirationTime},null,
          ]}>{sorted=><table className={ops.table}><thead><tr><th>{t('Name')}</th><th>{t('Client ID')}</th><th>{t('Assigned roles')}</th>
            <th>{t('Owner')}</th><th>{t('Secret expires')}</th><th>{t('Actions')}</th></tr></thead><tbody>
            {sorted.slice(current*size,(current+1)*size).map(app=><tr key={app.id}>
              <td><button className={styles.name} onClick={()=>setFlow({action:'edit',app})}><Blocks size={15}/>{app.name}</button>{app.description && <small className={styles.sub}>{app.description}</small>}</td>
              <td><code>{app.clientId}</code></td><td>{app.roles.map(r=>r.name).join(', ')}</td><td>{app.owner}</td>
              <td>{app.secretDetails ? <time dateTime={app.secretDetails.expirationTime}>{formatDate(app.secretDetails.expirationTime,{dateStyle:'medium',timeStyle:'short'})}</time> : t('No secret')}</td>
              <td><DropdownMenu><DropdownMenuTrigger asChild><Button size="sm" variant="outline" aria-label={t('Actions for {name}',{name:app.name})}><MoreHorizontal size={14}/>{t('Actions')}</Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end"><DropdownMenuItem onSelect={()=>setFlow({action:'edit',app})}>{t('Edit application')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={()=>setFlow({action:'rotate',app})}>{t(app.secretDetails ? 'Rotate secret' : 'Generate secret')}</DropdownMenuItem>
                  <DropdownMenuSeparator/><DropdownMenuItem className="text-destructive" onSelect={()=>setFlow({action:'remove',app})}>{t('Remove application')}</DropdownMenuItem>
                </DropdownMenuContent></DropdownMenu></td></tr>)}</tbody></table>}</SortableGrid></div> : <Empty>{t(term || role ? 'No matching records' : 'No registered applications')}</Empty>}
          <Pager count={rows.length} page={current} size={size} onChange={setPage} label="Applications"/>
        </FilterWorkspace></Panel>}
    </>}
  </main>
}
