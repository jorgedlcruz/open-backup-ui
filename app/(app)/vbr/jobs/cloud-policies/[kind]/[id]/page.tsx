// Open Backup UI v1.5.0
import { notFound } from 'next/navigation'
import { CloudPolicyView } from '@/components/cloud-policies/policy-view'
import { policyKinds, reportingPeriods } from '@/lib/cloud-policies/model'
import { validId } from '@/lib/investigation/model'

export default async function CloudPolicyDetails({ params, searchParams }: {
  params: Promise<{ kind: string; id: string }>; searchParams: Promise<{ period?: string }>
}) {
  const { kind: value, id } = await params
  const kind = policyKinds.find(entry => entry === value)
  if (!kind || !validId(id)) notFound()
  const search = await searchParams
  const period = reportingPeriods.find(value => value === search.period) ?? 'Daily'
  return <CloudPolicyView key={kind + period + id} kind={kind} id={id} period={period} />
}
