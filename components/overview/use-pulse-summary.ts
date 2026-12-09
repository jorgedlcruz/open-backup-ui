'use client'
// Open Backup UI v1.5.0
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { ApplicationRequestError } from '@/lib/api/application-request'
import { veeamApi } from '@/lib/api/veeam-client'
import type { HistoryDays, HistoryMode, HistorySource } from '@/lib/overview/history'
import { freshPulseSeed, type PulseHistoryPaging, type PulseParts, type PulseSourceSnapshot, type Timed } from '@/lib/overview/summary'

type Attempt<T> = { revision: number; generation: number; checkedAt: number; saved?: Timed<T>; paging?: PulseHistoryPaging; error?: string }
export type PulseRefresh = { revision: number; manual: boolean; ttlMs: number }
type Access = { generation: RefObject<number>; version:number; invalidate: (generation:number, message:string)=>void; error?: string }

function accessDenied(error:unknown) {
  return error instanceof ApplicationRequestError && (error.kind === 'access' || error.status === 401 || error.status === 403)
}

function waitForHistoryBatch(signal: AbortSignal, ms: number) {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>(resolve => {
    const timer = setTimeout(done, ms)
    function done() {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, {once:true})
  })
}

function useSummaryPart<K extends keyof PulseParts>(
  platform: HistorySource, enabled: boolean, part: K, mode: HistoryMode, days: HistoryDays,
  policy: PulseRefresh, seed: Timed<PulseParts[K]> | undefined, access: Access,
) {
  const {revision,manual,ttlMs} = policy
  const key = part === 'history' ? mode + ':' + days : part
  const [attempts, setAttempts] = useState<Record<string, Attempt<PulseParts[K]>>>({})
  const requests = useRef(new Map<string,AbortController>())
  const {generation,invalidate} = access
  // Keep scans in flight across range and platform filters. An explicit
  // refresh replaces them; an authenticated scope change remounts the hook.
  useEffect(() => {
    const active = requests.current
    return () => { for (const request of active.values()) request.abort(); active.clear() }
  }, [platform,revision])
  const attempt = attempts[key]
  const current = attempt?.generation === access.version ? attempt : undefined
  const live = current?.saved
  const usesDirectory = platform === 'vbm' && part === 'missed'
  // Persisted counts can outlive the directory backing the drilldown.
  const saved = !usesDirectory && access.version === 0 && seed && (!live || seed.updatedAt > live.updatedAt) ? seed : live
  const settled = attempt?.revision === revision && !attempt.paging?.hasMore
  const needsBackfill = platform === 'vbr' && part === 'history' && days === 30 && !saved?.value.complete
  const reusable = !manual && !needsBackfill && !!saved && freshPulseSeed(part,saved,Date.now(),mode,ttlMs)
  useEffect(() => {
    if (!enabled || settled || requests.current.has(key)) return
    // Other tabs may have just refreshed this scope. A user refresh always
    // starts a new revision; missing category detail must also be collected.
    if (reusable && saved) {
      setAttempts(previous=>({...previous,[key]:{revision,generation:generation.current,checkedAt:Date.now(),saved}}))
      return
    }
    const controller = new AbortController()
    requests.current.set(key,controller)
    const started = generation.current
    const {signal} = controller
    async function refresh() {
      let force = manual
      while (!signal.aborted && started === generation.current) {
        const saved = await veeamApi.getPulseSummaryPart(platform, part, mode, days, signal,force)
        if (signal.aborted || started !== generation.current) return
        setAttempts(previous => {
          const next = {...previous}
          function record(cacheKey:string, observation:Timed<PulseParts[K]>, paging?:PulseHistoryPaging) {
            const old = previous[cacheKey]
            if (old && old.generation > started) return
            const keepOld = old?.generation === started && old.saved && old.saved.updatedAt > observation.updatedAt
            next[cacheKey] = {revision, generation:started, checkedAt:Date.now(), paging, saved:keepOld ? old.saved : observation}
          }
          record(key, {value:saved.value,updatedAt:saved.updatedAt,retryAt:saved.retryAt}, saved.paging)
          for (const [range,observation] of Object.entries(saved.ranges ?? {})) {
            if (range !== String(days)) record(mode+':'+range,observation)
          }
          return next
        })
        if (!saved.paging?.hasMore) return
        force = true
        await waitForHistoryBatch(signal, saved.paging.retryAfterMs ?? 150)
      }
    }
    void refresh().catch((error: unknown) => {
      if (controller.signal.aborted) return
      const message = error instanceof Error ? error.message : 'Unavailable'
      if (accessDenied(error)) invalidate(started,message)
      setAttempts(previous => {
        const old = previous[key]
        if (old && old.generation > started) return previous
        return {...previous, [key]:{revision, generation:started, checkedAt:Date.now(), saved:!usesDirectory && old?.generation === started ? old.saved : undefined, error:message}}
      })
    }).finally(() => {
      if (requests.current.get(key) === controller) requests.current.delete(key)
    })
  }, [platform,enabled,part,key,mode,days,revision,manual,settled,generation,invalidate,reusable,saved,usesDirectory])
  const pending = enabled && !settled && !reusable
  const checkedAt = attempt?.checkedAt
  const observedAt = saved && Date.parse(saved.updatedAt)
  const reference = attempt?.error || attempt?.paging ? checkedAt : observedAt
  let nextRefreshAt = enabled && reference !== undefined ? reference + ttlMs : undefined
  if (nextRefreshAt && saved?.retryAt !== undefined) nextRefreshAt = Math.min(nextRefreshAt,saved.retryAt)
  if (part === 'history' && nextRefreshAt && observedAt && !attempt?.error && !attempt?.paging) {
    const nextUtcDay = (Math.floor(observedAt/86_400_000) + 1) * 86_400_000
    nextRefreshAt = Math.min(nextRefreshAt, nextUtcDay)
  }
  const visible = usesDirectory && pending ? undefined : saved
  return {value:visible?.value, updatedAt:visible?.updatedAt, nextRefreshAt, paging:current?.paging, pending, loading:pending && !visible, error:current?.error ?? (!current ? access.error : undefined)}
}

export function useSourceInventory(
  platform: HistorySource, enabled: boolean, initial: PulseSourceSnapshot | undefined,
  policy: PulseRefresh,
) {
  const [bootstrap, setBootstrap] = useState<PulseSourceSnapshot>()
  const [bootstrapDone,setBootstrapDone] = useState(false)
  const bootstrapRequest = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const [permission,setPermission] = useState<{version:number; error?:string}>({version:0})
  const invalidate = useCallback((started:number, message:string) => {
    if (started !== generation.current) return
    generation.current++
    setBootstrap(undefined)
    setPermission({version:generation.current,error:message})
  },[])
  const access = {generation,invalidate,...permission}
  useEffect(() => () => {
    bootstrapRequest.current?.abort()
    bootstrapRequest.current = null
  },[platform])
  useEffect(() => {
    if (!enabled || initial || bootstrapRequest.current) return
    // Legacy bearer sessions can only identify their snapshot after hydration.
    const controller = new AbortController()
    bootstrapRequest.current = controller
    const started = generation.current
    veeamApi.getPulseSnapshot(platform, controller.signal).then(saved => {
      if (!controller.signal.aborted && started === generation.current) setBootstrap(saved)
    }).catch((error:unknown) => {
      if (!controller.signal.aborted && accessDenied(error)) invalidate(started,error instanceof Error ? error.message : 'Unavailable')
    }).finally(()=>{
      if (!controller.signal.aborted) setBootstrapDone(true)
    })
  }, [enabled, initial, platform, invalidate])
  const saved = initial ?? bootstrap
  const ready = enabled && (!!initial || bootstrapDone)
  const inventory = useSummaryPart(platform, ready, 'inventory', 'jobs', 14, policy, saved?.inventory,access)
  return {platform, enabled, ready, inventory, saved, access}
}

export function useSourceSummary(
  source: ReturnType<typeof useSourceInventory>, activityEnabled: boolean,
  mode: HistoryMode, days: HistoryDays, policy: PulseRefresh,
) {
  const {platform, enabled, inventory, saved, access} = source
  const ready = source.ready && activityEnabled
  const supportsHistory = platform === 'vbr' || mode === 'jobs'
  const missed = useSummaryPart(platform, ready, 'missed', 'jobs', 14, policy, saved?.missed,access)
  const jobHistory = useSummaryPart(platform, ready, 'history', 'jobs', days, policy, saved?.history[`jobs:${days}`],access)
  const objectHistory = useSummaryPart(platform, ready && mode === 'objects' && supportsHistory, 'history', 'objects', days, policy, saved?.history[`objects:${days}`],access)
  const history = mode === 'jobs' ? jobHistory : objectHistory
  if (!enabled) return null
  return { platform, inventory, missed, history, jobHistory, supportsHistory, activityEnabled,
    refreshing: !source.ready || inventory.pending || missed.pending || history.pending || jobHistory.pending }
}

export type SourceSummary = NonNullable<ReturnType<typeof useSourceSummary>>
