'use client'
// Open Backup UI v1.4.0
import {useCallback,useEffect,useState} from 'react'
import {applicationRequest, ApplicationRequestError} from '@/lib/api/application-request'

export function useConsoleRead<T>(url:string,redirectOnExpiry=true) {
  const [revision,bump]=useState(0)
  const [result,setResult]=useState<{key:string;data?:T;error?:string}>()
  const key=url+'|'+revision
  useEffect(()=>{
    const controller=new AbortController()
    applicationRequest<T>(url,{signal:controller.signal,cache:'no-store'}).then(data=>{
      if(!controller.signal.aborted)setResult({key,data})
    }).catch(error=>{
      if(controller.signal.aborted)return
      if(redirectOnExpiry && error instanceof ApplicationRequestError && error.status===401)window.location.replace('/connect')
      else setResult({key,error:error instanceof Error ? error.message : 'Request failed.'})
    })
    return ()=>controller.abort()
  },[url,key,redirectOnExpiry])
  const refresh=useCallback(()=>bump(n=>n+1),[])
  return {...(result?.key===key?result:{}),refresh,loading:result?.key!==key}
}
