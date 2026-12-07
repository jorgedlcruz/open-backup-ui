'use client'
// Open Backup UI v1.4.0
import {useEffect,useRef,useState} from 'react'
import type {GoalAvailability} from '@/lib/restore-points/recovery-picker'
import {recoveryCatalogUpdated} from '@/lib/restore-points/catalog-refresh'
import {useCacheInterval} from '@/lib/cache/use-cache-interval'
import {catalogRequest} from './recovery-picker'

/** Warm the authenticated server cache without blocking the recovery activity grid. */
export function useRecoveryCatalog(refreshMs:number,sourceKey?:string){
  const {intervalMs,readInterval}=useCacheInterval(refreshMs)
  const [refreshing,setRefreshing]=useState(false),[error,setError]=useState('')
  const refreshRef=useRef<()=>Promise<void>>(async()=>{})
  useEffect(()=>{
    if(!sourceKey){setRefreshing(false);setError('');return}
    setError('')
    const controller=new AbortController()
    let pending:Promise<void>|undefined,queuedForce:Promise<void>|undefined,pendingForced=false,lastRead=0
    let timer:number|undefined
    const update=(force=false):Promise<void>=>{
      if(controller.signal.aborted)return Promise.resolve()
      if(pending){
        if(!force||pendingForced)return pending
        // An explicit refresh must not silently become a cache read because the
        // initial warm-up happened to be in flight. Queue one forced scan.
        return queuedForce??=pending.then(()=>update(true)).finally(()=>{queuedForce=undefined})
      }
      pendingForced=force
      setRefreshing(true)
      pending=catalogRequest<GoalAvailability>(sourceKey,'machines','goals',force?{refresh:'true'}:{},controller.signal)
        .then(async result=>{
          // Each visited history gets its own request deadline. Refresh two at a
          // time rather than tying all restore-point I/O to the catalog scan.
          const targets=result.pointRefreshes||[]
          let cursor=0,incomplete=!result.complete
          await Promise.all(Array.from({length:Math.min(2,targets.length)},async()=>{
            while(cursor<targets.length&&!controller.signal.aborted){
              const target=targets[cursor++]
              try{
                const page=await catalogRequest(sourceKey,target.kind,'points',{objectId:target.objectId,
                  ...(target.backupId?{backupId:target.backupId}:{}),pointLimit:String(target.pointLimit),refresh:'true'},controller.signal)
                if(!page.complete)incomplete=true
              }catch{incomplete=true}
            }
          }))
          if(controller.signal.aborted)return
          setError(incomplete?'Some recovery options could not be refreshed.':'')
          if(force)window.dispatchEvent(new CustomEvent(recoveryCatalogUpdated,{detail:{sourceKey}}))
        }).catch(e=>{
          if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Request failed.')
        }).finally(()=>{
          pending=undefined
          if(controller.signal.aborted)return
          setRefreshing(false)
          lastRead=Date.now()
          window.clearTimeout(timer)
          timer=window.setTimeout(visible,intervalMs)
        })
      return pending
    }
    refreshRef.current=()=>update(true)
    // Keep refreshing even when the wizard is closed. Visibility catches up after
    // a suspended browser; there is never more than one scan for this page.
    async function visible(){
      if(document.hidden || pending || Date.now()-lastRead<intervalMs)return
      const effective=await readInterval(controller.signal) ?? intervalMs
      if(!controller.signal.aborted && effective===intervalMs && Date.now()-lastRead>=effective)void update(true)
    }
    void update()
    document.addEventListener('visibilitychange',visible)
    return()=>{controller.abort();window.clearTimeout(timer);document.removeEventListener('visibilitychange',visible);refreshRef.current=async()=>{}}
  },[sourceKey,intervalMs,readInterval])
  return {refreshing,error,refresh:()=>refreshRef.current()}
}
