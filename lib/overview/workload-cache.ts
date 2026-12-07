// Open Backup UI v1.4.0
import { SearchCache } from '../search/cache'
import { cacheRefreshMs } from '../server/cache-settings'
import { isAuthorizationError, isAbortedRead } from '../recovery/catalog-cache'
import type { VbrReader } from '../server/vbr-read'
import type { PulseWorkloads } from './workloads'

type Detail = PulseWorkloads & { stale?:true }
type Load = (reader:VbrReader, retrySoon:()=>void)=>Promise<PulseWorkloads>
function transient(error:unknown) {
  if (isAbortedRead(error)) return true
  const status=error && typeof error==='object' && 'status' in error ? Number(error.status) : undefined
  return error instanceof TypeError || status===408 || status===429 || (status!==undefined && status>=500)
}

export function createVbrWorkloadCache(clock=Date.now, interval=cacheRefreshMs, limit=12) {
  // Missing schedules and unsupported assignments affect coverage. Only a retryable
  // source read gets the short retention used for an incomplete cache observation.
  const cache=new SearchCache<{complete:boolean;detail:Detail}>(clock,limit,interval)
  const previous=new Map<string,{value:PulseWorkloads;observedAt:number}>()
  return async (key:string, raw:VbrReader, load:Load, signal:AbortSignal, force=false):Promise<Detail>=>{
    const outcome=await cache.read(key,async()=>{
      let retry=false, denied=false
      const reader:VbrReader=async(...args)=>{
        try { return await raw(...args) }
        catch(error) {
          if (isAuthorizationError(error)) {denied=true;previous.delete(key)}
          else if (transient(error)) retry=true
          throw error
        }
      }
      function fallback():Detail|undefined {
        const saved=previous.get(key)
        if (!saved || denied || signal.aborted || clock()-saved.observedAt>2*interval()) return
        return {...saved.value,complete:false,stale:true,warnings:[
          ...saved.value.warnings,`VBR could not refresh workload details. Showing the observation from ${saved.value.asOf}.`,
        ]}
      }
      try {
        const detail=await load(reader,()=>{retry=true})
        signal.throwIfAborted()
        if (!retry && !denied) {
          previous.delete(key)
          previous.set(key,{value:detail,observedAt:clock()})
          if (previous.size>limit) previous.delete(previous.keys().next().value!)
        }
        // A returned collection is the current authorized evidence, even if it
        // contains no objects. Fall back only when no response can be returned.
        return {complete:!retry,detail}
      } catch(error) {
        if (isAuthorizationError(error)) previous.delete(key)
        else if (transient(error)) {
          const saved=fallback()
          if (saved) return {complete:false,detail:saved}
        }
        throw error
      }
    },signal,force)
    return outcome.detail
  }
}

const memory = globalThis as typeof globalThis & { pulseWorkloadDirectory?: SearchCache<PulseWorkloads>; vbrPulseWorkloadDetails?:ReturnType<typeof createVbrWorkloadCache> }
export const workloadCache = memory.pulseWorkloadDirectory ??= new SearchCache<PulseWorkloads>(Date.now, 12, cacheRefreshMs)
export const vbrWorkloadDetails = memory.vbrPulseWorkloadDetails ??= createVbrWorkloadCache()
