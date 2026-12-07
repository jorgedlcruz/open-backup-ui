// Open Backup UI v1.4.0
import { CloudPolicyView } from '@/components/cloud-policies/policy-view'
import { reportingPeriods } from '@/lib/cloud-policies/model'

export default async function CloudPoliciesPage({ searchParams }: {
  searchParams: Promise<{ kind?: string; period?: string }>
}) {
  const params = await searchParams
  const kind = params.kind === 'sla-based' ? 'sla-based' : 'schedule-based'
  const period = reportingPeriods.find(value => value === params.period) ?? 'Daily'
  return <CloudPolicyView key={kind + period} kind={kind} period={period} />
}
