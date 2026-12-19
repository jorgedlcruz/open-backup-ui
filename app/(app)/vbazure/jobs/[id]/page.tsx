'use client'
// Open Backup UI v1.6.0
import { Suspense } from 'react'
import { useParams } from 'next/navigation'
import { DataLoading } from '@/components/ui/data-loading'
import { JobDetails } from '@/components/vbazure/job-details'

export default function AzureJobPage() {
  const {id} = useParams<{id:string}>()
  return <Suspense fallback={<DataLoading status="Loading Azure policy…"/>}>
    <JobDetails key={id} id={id}/>
  </Suspense>
}
