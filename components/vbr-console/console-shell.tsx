'use client'
// Open Backup UI v1.4.0
import {useEffect,useState,type ReactNode} from 'react'
import {Activity,Aperture,BriefcaseBusiness,ChartNoAxesCombined,Clock3,Layers,LogOut,RotateCcw,Settings,Shield} from 'lucide-react'
import {Button} from '@/components/ui/button'
import {ModeToggle} from '@/components/mode-toggle'
import {OpenBackupLogo} from '@/components/brand/open-backup-logo'
import {SidebarProvider,Sidebar,SidebarHeader,SidebarContent,SidebarGroup,SidebarGroupLabel,SidebarMenu,SidebarMenuItem,SidebarMenuButton,SidebarInset,SidebarFooter,SidebarTrigger} from '@/components/ui/sidebar'
import {useI18n} from '@/components/providers/i18n-provider'
import {applicationRequest} from '@/lib/api/application-request'
import {APP_VERSION} from '@/lib/version'
import footer from '@/components/app-status-footer.module.css'
import crumbs from '@/components/app-breadcrumbs.module.css'

const groups=[
  {name:'Protection Pulse',items:[{view:'pulse',name:'Overview',path:'/overview',icon:Activity}]},
  {name:'Veeam Backup & Replication',items:[
    {view:'lens',name:'Protection Lens',path:'/vbr/lens/overview',icon:Aperture},
    {view:'operations',name:'Job Operations',path:'/vbr/lens/operations',icon:ChartNoAxesCombined},
    {view:'capacity',name:'Capacity Watch',path:'/vbr/lens/capacity',icon:Layers},
    {view:'jobs',name:'Jobs & Policies',path:'/vbr/jobs',icon:BriefcaseBusiness},
    {view:'workloads',name:'Protected Data',path:'/vbr/protected-data',icon:Shield},
    {view:'recovery',name:'Recovery Center',path:'/vbr/recovery-center',icon:RotateCcw},
    {view:'sessions',name:'Sessions',path:'/vbr/activity',icon:Clock3}]},
]
export function ConsoleShell({view,account,source,expiresAt,children}:{view:string;account:string;source:string;expiresAt:number;children:ReactNode}){
  const {t}=useI18n(),[error,setError]=useState('')
  useEffect(()=>{
    const check=()=>{if(Date.now()>=expiresAt)window.location.replace('/connect')}
    const timer=window.setTimeout(check,Math.max(0,expiresAt-Date.now()+2))
    const onShow=(event:PageTransitionEvent)=>{if(event.persisted)window.location.reload();else check()}
    window.addEventListener('pageshow',onShow)
    document.addEventListener('visibilitychange',check)
    return ()=>{clearTimeout(timer);window.removeEventListener('pageshow',onShow);document.removeEventListener('visibilitychange',check)}
  },[expiresAt])
  async function signOut(){
    try{await applicationRequest('/api/console/session',{method:'DELETE'});window.location.replace('/connect')}
    catch{setError(t('Request failed.'))}
  }
  const group=groups.find(g=>g.items.some(i=>i.view===view))
  const section=view==='settings'?'Settings':view==='history'?'Protection Pulse':group?.name||'Veeam Backup & Replication'
  const title=view==='settings'?'Data Sources':view==='history'?'Session history':group?.items.find(i=>i.view===view)?.name||'Overview'
  return <SidebarProvider><Sidebar><SidebarHeader><a href="/overview" className="flex h-12 items-center px-3"><OpenBackupLogo/></a></SidebarHeader>
    <SidebarContent>{groups.map(g=><SidebarGroup key={g.name}><SidebarGroupLabel>{t(g.name)}</SidebarGroupLabel><SidebarMenu>
      {g.items.map(({view:key,name,path,icon:Icon})=><SidebarMenuItem key={path}><SidebarMenuButton asChild isActive={key===view} tooltip={t(name)}>
        <a href={path}><Icon/><span>{t(name)}</span></a></SidebarMenuButton></SidebarMenuItem>)}
    </SidebarMenu></SidebarGroup>)}</SidebarContent>
    <SidebarFooter><SidebarMenuButton asChild isActive={view==='settings'}><a href="/settings/data-sources"><Settings/>{t('Settings')}</a></SidebarMenuButton></SidebarFooter></Sidebar>
    <SidebarInset><header data-slot="app-header" className="flex min-h-16 items-center gap-3 border-b bg-background px-5"><SidebarTrigger/><ModeToggle/>
      <span className="ml-auto truncate text-sm text-muted-foreground" title={account}>{source}</span><Button variant="outline" size="sm" onClick={signOut}><LogOut size={14}/>{t('Sign out')}</Button>
    </header><div className="app-content"><nav className={crumbs.trail} aria-label={t('Breadcrumb')}><ol><li>{t(section)}</li><li><span className={crumbs.separator}>/</span>{t(title)}</li></ol></nav>
      {error&&<p role="alert">{error}</p>}{children}</div>
      <footer className={footer.footer}><div className={footer.strip}><span className={footer.version}>{t('Open Backup UI v{version}',{version:APP_VERSION})}</span></div></footer>
    </SidebarInset></SidebarProvider>
}
