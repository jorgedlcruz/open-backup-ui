// Open Backup UI v1.4.0
export const policyKinds = ['schedule-based', 'sla-based'] as const
export type PolicyKind = typeof policyKinds[number]
export const reportingPeriods = ['Daily', 'Weekly', 'Monthly'] as const
export type ReportingPeriod = typeof reportingPeriods[number]
export const policyActions = ['start', 'stop', 'enable', 'disable'] as const
export type PolicyAction = typeof policyActions[number]

export interface CloudPolicy {
  id: string
  uniqueId?: string
  name: string
  description?: string
  workload: string
  provider: string
  appliance: string
  enabled: boolean
  result?: string
  syncState?: string
  lastRun?: string
  nextRun?: string
  lastDuration?: string
  protectedCount?: number
  excludedCount?: number
  priority?: number
  created?: string
  createdBy?: string
  modified?: string
  modifiedBy?: string
  scheduleConfigured?: boolean
  schedule: string[]
  tiers: { name: string; status: string; sla?: number }[]
}

export interface CloudPolicySnapshot {
  policies: CloudPolicy[]
  sourceKey: string
  consoleUrl: string
}

export const cloudWorkloadNames: Record<string, string> = {
  Aws_EC2: 'Amazon EC2', Aws_RDS: 'Amazon RDS', Aws_VPC: 'Amazon VPC', Aws_EFS: 'Amazon EFS',
  Aws_DynamoDb: 'Amazon DynamoDB', Aws_FSx: 'Amazon FSx', Aws_Redshift: 'Amazon Redshift',
  Aws_RedshiftServerless: 'Amazon Redshift Serverless', Aws_Ec2SlaBased: 'Amazon EC2',
  Azure_VM: 'Azure VM', Azure_VmSla: 'Azure VM', Azure_SQL: 'Azure SQL',
  Azure_FileShare: 'Azure Files', Azure_Vnet: 'Azure Virtual Network', Azure_CosmosDb: 'Azure Cosmos DB',
  Azure_PostgresFlexibleServer: 'Azure Database for PostgreSQL Flexible Server', Google_Instance: 'Google Cloud VM',
  Google_MySql: 'Google Cloud SQL for MySQL', Google_PostgreSql: 'Google Cloud SQL for PostgreSQL', Google_Spanner: 'Google Cloud Spanner',
}
export const workloadName = (value: string) => cloudWorkloadNames[value] ?? value
export const providerName = (value: string) => ({ Aws: 'AWS', Azure: 'Microsoft Azure', Google: 'Google Cloud' })[value] ?? value

export const policyTierNames = ['Snapshot', 'Replica', 'Backup', 'Archive', 'Backup copy', 'Indexing', 'Continuous backup', 'Backup to repository'] as const

export function policyDetailHref(kind: PolicyKind, period: ReportingPeriod, id: string) {
  return '/vbr/jobs/cloud-policies/' + kind + '/' + encodeURIComponent(id) + (kind === 'sla-based' ? '?period=' + period : '')
}

export function policyOutcomes(policy: CloudPolicy, kind: PolicyKind): string[] {
  if (kind === 'schedule-based') return [policy.result || 'Not reported']
  // A snapshot can meet its SLA while a backup misses its SLA in the same window.
  const reported = [...new Set(policy.tiers.map(tier => tier.status))]
  return reported.length ? reported : ['Not reported']
}

export function policyStateLabel(value: string): string {
  return ({
    MissedSla: 'Missed SLA', MetSla: 'Met SLA', NotAvailable: 'Not available',
    NeverExecuted: 'Never run', NeverStarted: 'Never started', NotSupported: 'Not applicable', NotConfigured: 'Not configured',
  })[value] ?? value
}

export function availableActions(policy: CloudPolicy, kind: PolicyKind): PolicyAction[] {
  const actions: PolicyAction[] = [policy.enabled ? 'disable' : 'enable']
  if (kind === 'schedule-based') {
    if (policy.result === 'Running') actions.unshift('stop')
    else if (policy.result !== 'Stopping') actions.unshift('start')
  }
  return actions
}
