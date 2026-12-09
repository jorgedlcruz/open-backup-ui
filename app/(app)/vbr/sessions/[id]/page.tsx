"use client"
// Open Backup UI v1.5.0

import { useParams, useSearchParams } from 'next/navigation'
import { SessionPage } from '@/components/investigation/session-investigation'
import { validId } from '@/lib/investigation/model'

export default function SessionDetailsPage() {
  const { id } = useParams<{ id: string }>()
  const query = useSearchParams()
  const sourceKey = query.get('sourceKey') || undefined
  const task = query.get('task')
  const taskId = task && validId(task) ? task : undefined
  return <SessionPage key={JSON.stringify([id, sourceKey, taskId])} id={id.toLowerCase()} sourceKey={sourceKey} initialTask={taskId} />
}
