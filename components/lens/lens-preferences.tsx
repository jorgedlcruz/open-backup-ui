'use client'
// Open Backup UI v1.6.0
import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react'
import {useI18n} from '@/components/providers/i18n-provider'
import {useRouter} from 'next/navigation'
import {lenses,type LensId} from '@/lib/lens/navigation'
import {azureLenses,type AzureLens} from '@/lib/vbazure/navigation'

type Preference<Id extends string>={defaultView:Id;saving:Id|null;error:string;message:string;save:(view:Id)=>Promise<void>}
const Context=createContext<Preference<LensId>|null>(null)
const AzureContext=createContext<Preference<AzureLens>|null>(null)

function usePreference<Id extends string>(initialDefault:Id,endpoint:string,views:readonly {id:Id;title:string}[]):Preference<Id>{
  const {t}=useI18n()
  const [defaultView,setDefaultView]=useState(initialDefault),[saving,setSaving]=useState<Id|null>(null),[error,setError]=useState(''),[message,setMessage]=useState(''),pending=useRef(false),router=useRouter()
  useEffect(()=>setDefaultView(initialDefault),[initialDefault])
  const save=async(view:Id)=>{
    if(pending.current||view===defaultView)return
    pending.current=true;setSaving(view);setError('');setMessage('')
    try{
      const response=await fetch(endpoint,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({defaultView:view})}),data=await response.json()
      if(!response.ok)throw new Error(data.error==='Change your default Lens from this application.'?t('Change your default Lens from this application.'):data.error==='Choose a valid default Lens.'?t('Choose a valid default Lens.'):data.error||t('Your default view could not be saved.'))
      const saved=views.find(lens=>lens.id===view && lens.id===data.defaultView)
      if(!saved)throw new Error(t('The default view could not be confirmed. Reload and try again.'))
      setDefaultView(saved.id);setMessage(t('{view} will open after sign-in, in this browser.',{view:t(saved.title)}))
      // Invalidate any cached landing redirect that used the previous cookie.
      router.refresh()
    }catch(e){setError(e instanceof Error?e.message:t('Your default view could not be saved. Try again.'))}
    finally{pending.current=false;setSaving(null)}
  }
  return {defaultView,saving,error,message,save}
}

export function LensPreferences({initialDefault,children}:{initialDefault:LensId;children:ReactNode}){
  const preference=usePreference(initialDefault,'/api/settings/protection-lens',lenses)
  return <Context.Provider value={preference}>{children}</Context.Provider>
}
export function AzureLensPreferences({initialDefault,children}:{initialDefault:AzureLens;children:ReactNode}){
  const preference=usePreference(initialDefault,'/api/settings/azure-lens',azureLenses)
  return <AzureContext.Provider value={preference}>{children}</AzureContext.Provider>
}
export function useOptionalLensPreference(){return useContext(Context)}
export function useAzureLensPreference(){return useContext(AzureContext)}
