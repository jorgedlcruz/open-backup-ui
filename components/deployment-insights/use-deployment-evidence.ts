'use client'
// Open Backup UI v1.4.0
import { useEffect, useRef, useState } from 'react'
import { ApplicationRequestError } from '@/lib/api/application-request'
import { veeamApi } from '@/lib/api/veeam-client'
import { defaultDeploymentScope,deploymentScopeQuery,type DeploymentScope } from '@/lib/deployment-insights/scope'
import type { ScopedDeploymentInsights } from '@/lib/deployment-insights/scoped-model'
import { observeJobSourceChanges } from '@/lib/job-builder/source-change'

type View = {model:ScopedDeploymentInsights; version:string; sourceKey:string; scopeKey:string}
type Mode = 'read' | 'refresh' | 'enrich'

// Revalidate the scope and principal on every navigation before reusing rows
// held in this tab. Returning to a known combination only transfers a version.
const cached=new Map<string,View>()

export function useDeploymentEvidence(scope:DeploymentScope=defaultDeploymentScope) {
  const scopeKey=deploymentScopeQuery(scope)
  const [view,setView]=useState<View|null>(null)
  const [error,setError]=useState(''), [reading,setReading]=useState(true)
  const [generation,setGeneration]=useState(0)
  const manual=useRef(false)
  useEffect(()=>{
    const controller=new AbortController()
    let pending=false, next:Mode='read', timer:ReturnType<typeof setTimeout>
    setError('')
    function schedule(mode:Mode, delay:number) {
      next=mode
      timer=setTimeout(()=>{if (!document.hidden) void load(next)},delay)
    }
    async function load(mode:Mode) {
      if (pending || controller.signal.aborted) return
      pending=true
      setReading(true)
      const sent=cached.get(scopeKey)
      try {
        const reply=await veeamApi.getDeploymentView(controller.signal,mode,sent?.version,scopeKey)
        if (controller.signal.aborted) return
        const valid=reply.model ? {version:reply.version,sourceKey:reply.sourceKey,model:reply.model,scopeKey}
          : sent?.version===reply.version && sent.sourceKey===reply.sourceKey ? sent : null
        if (!valid) throw new ApplicationRequestError('Unable to read deployment evidence.','response',409)
        cached.delete(scopeKey)
        cached.set(scopeKey,valid)
        if (cached.size>16) cached.delete(cached.keys().next().value!)
        setView(valid); setError('')
        schedule(reply.pending ? 'enrich' : 'read',reply.pending ? 2500 : 60000)
      } catch (failure) {
        if (controller.signal.aborted) return
        const access=failure instanceof ApplicationRequestError && (failure.kind==='access' || [400,401,403,409].includes(failure.status))
        if (access) {cached.clear();setView(null)}
        setError(failure instanceof Error ? failure.message : 'Unable to read deployment evidence.')
        if (!access) schedule('read',60000)
      } finally {
        pending=false
        if (!controller.signal.aborted) setReading(false)
      }
    }
    const resume=()=>{if (!document.hidden && !pending){clearTimeout(timer);void load(next)}}
    const invalidate=()=>{
      controller.abort();clearTimeout(timer)
      cached.clear();manual.current=false
      setView(null);setError('');setReading(true);setGeneration(value=>value+1)
    }
    const stopObserving=observeJobSourceChanges(invalidate)
    document.addEventListener('visibilitychange',resume)
    const mode=manual.current ? 'refresh' : 'read'
    manual.current=false
    void load(mode)
    return ()=>{controller.abort();clearTimeout(timer);stopObserving?.();document.removeEventListener('visibilitychange',resume)}
  },[generation,scopeKey])
  const current=view?.scopeKey===scopeKey ? view : null
  return {model:current?.model ?? null,selectionJobs:view?.model.selectionJobs ?? [],sourceKey:view?.sourceKey ?? null,error,reading:reading || (!current && !error),
    reload:()=>{manual.current=true;setGeneration(value=>value+1)}}
}
