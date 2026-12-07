// Open Backup UI v1.4.0
import { z } from 'zod'
import { VbrRecoveryError } from '../recovery/error'
import type { RecoverySend } from '../server/vbr-recovery'
import type { PolicyKind } from './model'

const applianceSchema = z.array(z.object({ tag: z.string().min(1), name: z.string().nullish(), type: z.string() })
  .transform(row => ({ ...row, name: row.name || row.tag })))
const workloadsSchema = z.object({ data: z.array(z.object({
  workloadType: z.string(), workloadGroup: z.string(), platform: z.string(),
})) })
export interface PolicySetup {
  appliances: z.infer<typeof applianceSchema>
  workloads: z.infer<typeof workloadsSchema>['data']
  consoleUrl: string
}

export async function loadPolicySetup(send: RecoverySend, kind: PolicyKind) {
  const [deployed, available] = await Promise.all([
    send('/private-api/v1/publicCloud/appliances', { method: 'POST' }),
    send('/private-api/v1/publicCloud/availableWorkloads'),
  ])
  const appliances = applianceSchema.safeParse(deployed)
  const workloads = workloadsSchema.safeParse(available)
  if (!appliances.success || !workloads.success) throw new VbrRecoveryError('VBR returned invalid cloud policy options.', 502)
  const configured = new Set(appliances.data.map(value => value.type))
  const slaTypes = new Set(['Aws_Ec2SlaBased', 'Azure_VmSla'])
  // VBR manages these network policies automatically and omits them from New Policy.
  const managedNetworks = new Set(['Aws_VPC', 'Azure_Vnet'])
  const choices = workloads.data.data.filter(row => configured.has(row.platform) &&
    !managedNetworks.has(row.workloadType) && slaTypes.has(row.workloadType) === (kind === 'sla-based'))
  return {
    appliances: appliances.data,
    workloads: [...new Map(choices.map(row => [row.workloadType, row])).values()],
  }
}
