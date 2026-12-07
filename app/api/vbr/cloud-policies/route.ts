// Open Backup UI v1.4.0
import { NextRequest } from 'next/server'
import { z } from 'zod'
import { checkSource, VbrRecoveryError } from '@/lib/recovery/error'
import { withVbrRecovery } from '@/lib/server/vbr-recovery'
import { availableActions, policyActions, policyKinds, reportingPeriods } from '@/lib/cloud-policies/model'
import { loadCloudPolicies } from '@/lib/cloud-policies/load'
import { loadPolicySetup } from '@/lib/cloud-policies/setup'

export const dynamic = 'force-dynamic'
const query = z.object({
  kind: z.enum(policyKinds).default('schedule-based'), period: z.enum(reportingPeriods).default('Daily'),
  id: z.string().uuid().transform(id => id.toLowerCase()).optional(), view: z.enum(['setup']).optional(),
})
const actionRequest = z.object({
  kind: z.enum(policyKinds), id: z.string().uuid().transform(id => id.toLowerCase()),
  sourceKey: z.string().length(64), action: z.enum(policyActions),
}).strict()

export function GET(request: NextRequest) {
  return withVbrRecovery(request, async ({ getExplorer, sourceKey }) => {
    const params = query.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!params.success) throw new VbrRecoveryError('Invalid cloud policy filters.')
    const { kind, period, id, view } = params.data
    const web = getExplorer()
    const consoleUrl = new URL('/cloud-policies/policies/' + kind, web.origin).href
    if (view === 'setup') return { ...await loadPolicySetup(web.send, kind), consoleUrl }
    const policies = await loadCloudPolicies(web.send, kind, period, id)
    return { sourceKey, policies, consoleUrl }
  }, { minimumRevision: '1.3-rev3' })
}

export function POST(request: NextRequest) {
  return withVbrRecovery(request, async ({ getExplorer, sourceKey }) => {
    const parsed = actionRequest.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw new VbrRecoveryError('Invalid cloud policy action.')
    const { id, action, kind } = parsed.data
    checkSource(parsed.data.sourceKey, sourceKey)
    const { send } = getExplorer()
    const [policy] = await loadCloudPolicies(send, kind, 'Daily', id)
    if (!availableActions(policy, kind).includes(action)) {
      throw new VbrRecoveryError('The policy state changed. Refresh before continuing.', 409)
    }
    const body = action === 'start' ? { performActiveFull: false } : action === 'stop' ? { gracefulStop: false } : undefined
    await send('/api/v1/jobs/' + id + '/' + action, { method: 'POST', body, mutation: true })
    return { accepted: true }
  }, { minimumRevision: '1.3-rev3' })
}
