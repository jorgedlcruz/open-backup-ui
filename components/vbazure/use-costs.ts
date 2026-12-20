'use client'
// Open Backup UI v1.6.0
import { useCallback, useState } from 'react'
import { useEvidence } from '@/components/investigation/shared'
import { applicationRequest } from '@/lib/api/application-request'
import type { AzureCostHistory } from '@/lib/vbazure/cost-history'
import type { AzureCosts } from '@/lib/vbazure/costs'

type CostResponse = { data: AzureCosts; source: { id: string; name: string }; asOf: string }

function useCostFeed<T extends CostResponse | AzureCostHistory>(path: string) {
  const [revision, setRevision] = useState(0)
  const load = useCallback(async (signal: AbortSignal) => {
    let force = revision > 0
    while (true) {
      signal.throwIfAborted()
      const response = await applicationRequest<T | { pending: true }>(
        path + (force ? '&refresh=1' : ''), { signal },
      )
      if (!('pending' in response)) return response
      // Follow the existing simulation. Forcing a new one on every poll could keep it pending.
      force = false
      await new Promise(resolve => setTimeout(resolve, 1000))
    }
  }, [path, revision])
  const result = useEvidence(load, revision)
  return { ...result, refresh: () => setRevision(n => n + 1) }
}

export function useAzureCosts() {
  return useCostFeed<CostResponse>('/api/vbazure?view=costs')
}

export function useCostHistory(days: number) {
  return useCostFeed<AzureCostHistory>('/api/vbazure/cost-history?days=' + days)
}
