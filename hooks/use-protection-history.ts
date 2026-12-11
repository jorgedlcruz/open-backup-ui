// Open Backup UI v1.5.0
'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sourceLabel } from '@/lib/overview/directory'
import { readProtectionHistoryBatches } from '@/lib/api/protection-history'
import { mergeHistory, type HistoryDays, type HistoryMode, type HistoryResult, type HistorySource } from '@/lib/overview/history'

type SourceResult = {source: HistorySource; revision: number; result: HistoryResult; paging?: boolean}
const empty: SourceResult[] = []
const untranslated = (label: string) => label

export function useProtectionHistory(mode: HistoryMode, days: HistoryDays, sources: readonly HistorySource[], parent?: string, day?: string, asOf?: Partial<Record<HistorySource,string|null>>, translate = untranslated) {
  const [revision, setRevision] = useState(0)
  const lastRefresh = useRef(0)
  const refresh = useCallback(() => setRevision(n => n + 1), [])
  const vbr = sources.includes('vbr')
  const vbm = sources.includes('vbm')
  const vbrAsOf = asOf?.vbr, vbmAsOf = asOf?.vbm
  const key = JSON.stringify([mode, days, vbr, vbm, parent, day, vbrAsOf, vbmAsOf])
  const [snapshot, setSnapshot] = useState<{key: string; results: SourceResult[]}>({key: '', results: []})

  useEffect(() => {
    const controller = new AbortController()
    const force = lastRefresh.current !== revision
    lastRefresh.current = revision
    async function load(source: HistorySource) {
      function publish(result: HistoryResult, paging = false) {
        if (!controller.signal.aborted) {
          setSnapshot(previous => ({key, results: [...(previous.key === key ? previous.results.filter(item => item.source !== source) : []), {source, revision, result, paging}]}))
        }
      }
      const cutoff = source === 'vbr' ? vbrAsOf : vbmAsOf
      let result: HistoryResult
      try {
        const pages=readProtectionHistoryBatches(source,mode,days,{parent,day,asOf:cutoff,refresh:force,signal:controller.signal})
        for (;;) {
          const page=await pages.next()
          if(page.done) {result=page.value;break}
          publish(page.value,true)
        }
      } catch (error) {
        const platform = translate(sourceLabel(source))
        const message = error instanceof Error ? error.message : 'Session history could not be loaded.'
        result = {rows: [], available: false, complete: false, warnings: [platform + ' · ' + translate(message)]}
      }
      publish(result)
    }
    if (vbr) void load('vbr')
    if (vbm) void load('vbm')
    return () => controller.abort()
  }, [mode, days, key, revision, vbr, vbm, parent, day, vbrAsOf, vbmAsOf, translate])

  const results = snapshot.key === key ? snapshot.results : empty
  const history = useMemo(() => mergeHistory(results), [results])
  const pendingSources = sources.filter(source => !results.some(item =>
    item.source === source && (item.revision === revision || item.result.available)))
  const loading = pendingSources.length > 0
  const paging = results.some(item => item.paging)
  const refreshing = loading || paging || results.some(item => item.revision !== revision)
  return {...history, complete: history.complete && !loading && !paging, loading: loading || paging, refreshing, pendingSources, refresh}
}
