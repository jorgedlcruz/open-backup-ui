// Open Backup UI v1.4.0
import { NewCloudPolicy } from '@/components/cloud-policies/new-policy'
export default async function NewPolicyPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const kind = (await searchParams).kind === 'sla-based' ? 'sla-based' : 'schedule-based'
  return <NewCloudPolicy key={kind} kind={kind}/>
}
