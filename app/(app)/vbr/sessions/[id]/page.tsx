"use client"
// Open Backup UI v1.4.0

import { useParams, useSearchParams } from 'next/navigation'
import { SessionPage } from '@/components/investigation/session-investigation'

export default function SessionDetailsPage() {
  const { id } = useParams<{ id: string }>()
  const sourceKey = useSearchParams().get('sourceKey') || undefined
  return <SessionPage key={id + (sourceKey || '')} id={id.toLowerCase()} sourceKey={sourceKey} />
}
