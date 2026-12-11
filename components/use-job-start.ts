'use client'
// Open Backup UI v1.5.0
import { useCallback, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { useI18n } from '@/components/providers/i18n-provider'
import { JobStartError, type JobStartTarget } from '@/lib/api/job-start'
import { veeamApi } from '@/lib/api/veeam-client'

export function useJobStart() {
  const { t } = useI18n()
  const router = useRouter()
  const pending = useRef(new Set<string>())
  const [starting, setStarting] = useState<ReadonlySet<string>>(() => new Set())
  const start = useCallback(async (job: JobStartTarget, payload?: Record<string, unknown>) => {
    if (pending.current.has(job.id)) return 'pending'
    pending.current.add(job.id)
    setStarting(new Set(pending.current))
    const history = '/vbr/jobs/' + encodeURIComponent(job.id)
    const viewHistory = { label: t('Session history'), onClick: () => router.push(history) }
    try {
      const receipt = await veeamApi.startJob(job.id, payload)
      const sessionId = receipt.sessionId
      const action = sessionId ? { label: t('View session'), onClick: () => router.push('/vbr/sessions/' + encodeURIComponent(sessionId)) } : viewHistory
      toast.success(t('Start request accepted for {name}', { name: job.name }), { action })
      return 'accepted'
    } catch (cause) {
      if (!(cause instanceof JobStartError)) throw cause
      if (cause.uncertain) {
        toast.warning(t(cause.message), { action: viewHistory })
        return 'unconfirmed'
      }
      toast.error(t(cause.message))
      return 'rejected'
    } finally {
      pending.current.delete(job.id)
      setStarting(new Set(pending.current))
    }
  }, [router, t])
  return { start, starting }
}
