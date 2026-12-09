'use client'
// Open Backup UI v1.5.0
import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Info } from 'lucide-react'
import { useI18n } from '@/components/providers/i18n-provider'
import { DataLoading } from '@/components/ui/data-loading'
import { applicationRequest } from '@/lib/api/application-request'
import { observeJobSourceChanges } from '@/lib/job-builder/source-change'
import { vbrRevisions } from '@/lib/vbr/version-response'
import { minimumVbrRevision, supportsVbrRevision, vbrRelease, type VbrRevision } from '@/lib/vbr/view-requirements'

export function useVbrRevision() {
  const [selection, setSelection] = useState(0)
  const [result, setResult] = useState<{selection: number; revision: VbrRevision | null} | null>(null)
  useEffect(() => observeJobSourceChanges(() => setSelection(value => value + 1)), [])
  useEffect(() => {
    const controller = new AbortController()
    applicationRequest<{revision: VbrRevision}>('/api/vbr/api-revision', { signal: controller.signal })
      .then(({ revision }) => {
        if (!controller.signal.aborted) setResult({ selection, revision: vbrRevisions.includes(revision) ? revision : null })
      })
      .catch(() => {
        // Restricted serverInfo access must still allow the feature's own authorization and errors.
        if (!controller.signal.aborted) setResult({ selection, revision: null })
      })
    return () => controller.abort()
  }, [selection])
  const current = result?.selection === selection ? result : null
  return { revision: current?.revision ?? null, loading: !current }
}

export function VbrRevisionGate({ minimum, children }: { minimum: VbrRevision; children: ReactNode }) {
  const { revision, loading } = useVbrRevision()
  const { t } = useI18n()
  if (loading) return <DataLoading compact/>
  if (!revision || supportsVbrRevision(revision, minimum)) return children
  return <section className="rounded-xl border bg-card p-6 text-card-foreground" role="status">
    <div className="flex items-center gap-2"><Info size={18} aria-hidden="true"/><h2 className="font-semibold">{t('VBR update required')}</h2></div>
    <p className="mt-2 text-sm text-muted-foreground">{t('This view requires Veeam Backup & Replication {release} or later (REST API {required}). The selected server supports REST API {current}.', { release: vbrRelease[minimum], required: minimum, current: revision })}</p>
    <Link href="/settings/data-sources" className="mt-3 inline-block text-sm font-medium underline">{t('Data Sources')}</Link>
  </section>
}

export function VbrRouteGate({ children }: {children: ReactNode}) {
  const path = usePathname()
  const minimum = minimumVbrRevision(path)
  return minimum ? <VbrRevisionGate minimum={minimum}>{children}</VbrRevisionGate> : children
}
