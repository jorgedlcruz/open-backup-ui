'use client'
// Open Backup UI v1.5.0
import { useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '@/components/providers/i18n-provider'
import { veeamApi } from '@/lib/api/veeam-client'
import { enrichProtectedRows, type PulseWorkloads } from '@/lib/overview/workloads'
import { sourceLabel } from '@/lib/overview/directory'
import type { HistorySource } from '@/lib/overview/history'

export type PulseSources = Record<HistorySource, string | null>
type Result = {platform: HistorySource; identity: string; revision: number; protectedCategory?: string; data?: PulseWorkloads; error?: string}

function useSource(platform: HistorySource, identity: string | null, revision: number, protectedCategory?: string) {
  const [result, setResult] = useState<Result>()
  const lastRevision = useRef(revision)
  useEffect(() => {
    if (!identity) return
    const controller = new AbortController()
    const force = lastRevision.current !== revision
    lastRevision.current = revision
    const scope = {platform, identity, revision, protectedCategory}
    veeamApi.getPulseWorkloads(platform, controller.signal, force, protectedCategory).then(data => {
      if (!controller.signal.aborted) setResult({...scope, data})
    }).catch(error => {
      if (controller.signal.aborted) return
      setResult(previous => ({
        ...scope,
        data: previous?.identity === identity && previous.protectedCategory === protectedCategory ? previous.data : undefined,
        error: error instanceof Error ? error.message : 'Protected inventory is unavailable.',
      }))
    })
    return () => controller.abort()
  }, [platform, identity, revision, protectedCategory])
  return identity && result?.identity === identity && result.protectedCategory === protectedCategory &&
    (result.revision === revision || result.data) ? result : null
}

export function usePulseWorkloads({vbr, vbm}: PulseSources, revision = 0, protectedCategory?: string, vbrLabel = 'VBR') {
  const { t } = useI18n()
  const backup = useSource('vbr', vbr, revision), cloud = useSource('vbm', vbm, revision)
  const quickSource = protectedCategory !== undefined ? vbr : null
  const inventory = useSource('vbr', quickSource, revision, protectedCategory)
  const visibleBackup = useMemo(() => {
    if (!inventory?.data) return backup
    if (!backup?.data) return {...inventory, error:backup?.error}
    return {...backup, data:enrichProtectedRows(inventory.data,backup.data)}
  },[backup,inventory])
  const results = [visibleBackup, cloud].filter((source): source is Result => !!source)
  const pendingSources: HistorySource[] = []
  if (vbr && !visibleBackup?.data && (!backup || (quickSource && !inventory))) pendingSources.push('vbr')
  if (vbm && !cloud) pendingSources.push('vbm')
  const loading = pendingSources.length > 0
  const enrichingVbr = !!inventory?.data && !backup
  return {
    rows: results.flatMap(source => source.data?.rows ?? []),
    available: results.some(source => source.data),
    complete: !loading && !enrichingVbr && results.length > 0 && results.every(source => source.data?.complete && !source.error),
    loading,
    refreshing: loading || enrichingVbr || results.some(source => source.revision !== revision),
    enrichingVbr,
    pendingSources,
    loadingLabels: pendingSources.map(platform => t(platform === 'vbr' ? vbrLabel : sourceLabel(platform))),
    unavailableSources: results.filter(source => !source.data).map(source => source.platform),
    warnings: results.flatMap(source => [...(source.data?.warnings || []), ...(source.error ? [source.error] : [])]
      .map(message => t(source.platform === 'vbr' ? vbrLabel : sourceLabel(source.platform)) + ' · ' + t(message))),
  }
}
