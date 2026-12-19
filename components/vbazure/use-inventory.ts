'use client'
// Open Backup UI v1.6.0
import { useCallback, useEffect, useRef, useState } from 'react'
import { applicationRequest } from '@/lib/api/application-request'
import type { AzureInventory } from '@/lib/vbazure/model'

type Snapshot = {data: AzureInventory; asOf: string; source: {id: string; name: string}}
export function useAzureInventory({history = false, days = 30}: {history?: boolean; days?: 7 | 30} = {}) {
  const [snapshot, setSnapshot] = useState<{key: string; result: Snapshot}>()
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const applied = useRef(0)
  const refresh = useCallback(() => setRevision(n => n + 1), [])
  const key = new URLSearchParams({view: history ? 'tasks' : 'inventory', days: String(days)}).toString()
  const result = snapshot?.key === key ? snapshot.result : undefined
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    setLoading(true)
    setError(undefined)
    async function load() {
      let force = revision !== applied.current
      applied.current = revision
      while (!signal.aborted) {
        const url = '/api/vbazure?' + key + (force ? '&refresh=1' : '')
        const value = await applicationRequest<Snapshot | {pending: true}>(url, {signal})
        if ('pending' in value) {
          force = false
          await new Promise(resolve => setTimeout(resolve, 1000))
          continue
        }
        if (!signal.aborted) setSnapshot({key, result: value})
        break
      }
    }
    load().catch(err => { if (!signal.aborted) setError(err.message) })
      .finally(() => { if (!signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [key, revision])
  return {data: result?.data, asOf: result?.asOf, sourceName: result?.source.name, error, loading, refresh}
}
