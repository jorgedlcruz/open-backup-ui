// Open Backup UI v1.6.0
import type { CostVariance } from './cost-variance'
import type { BackupSpend } from './backup-spend'

export type AzureApp = {accountId:string; name:string; tenantId:string; clientId:string; subscriptionIds:string[]}
export type AzureSubscription = {id:string; name:string; tenantId:string}
export type SpendScope = {subscriptionId:string; groups:string[]}
export const maxAzureSubscriptions = 20

// Only GUIDs from the selected scopes can enter the shell. Resource groups
// filter billing results and never change the Reader role assignment.
export function azureReaderCommand(tenantId:string, subscriptionIds:readonly string[]):string {
  const guid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
  if (!guid.test(tenantId) || !subscriptionIds.length || subscriptionIds.some(id => !guid.test(id))) return ''
  const ids = [...new Set(subscriptionIds.map(id => id.toLowerCase()))]
  if (ids.length > maxAzureSubscriptions) return ''
  // Give each run its own name. Azure CLI can update a service principal if its name is reused.
  const create = [
    'az ad sp create-for-rbac',
    '  --name "OpenBackupUI-Reader-$(date -u +%Y%m%d%H%M%S)-$RANDOM"',
    '  --role Reader',
    '  --scopes',
    ...ids.map(id => '    "/subscriptions/' + id + '"'),
    '  --output json',
  ].join(' \\' + '\n  ')
  return [
    'if [[ "$(az account show --query tenantId -o tsv)" == "' + tenantId.toLowerCase() + '" ]]; then',
    '  ' + create,
    'else',
    '  echo "Switch Cloud Shell to the selected Azure tenant and try again." >&2',
    '  false',
    'fi',
  ].join('\n')
}

export type AccessChoice = {
  accountId?:string; tenantId:string; clientId:string; scopes:SpendScope[]; costs:boolean; confirmed:boolean
}
export type AccessInfo = {
  source:{id:string;name:string}
  accounts:AzureApp[]
  subscriptions:AzureSubscription[]
  connection?:AccessChoice & {environment?:boolean}
  secure:boolean
}
export type SpendResponse = {
  source:string; status:'disconnected'|'disabled'|'ready'|'throttled'; asOf?:string; retryAt?:string
  scopes?:{name:string; groups:string[]; totals:{currency:string; amount:number}[]}[]
  comparisons?:CostVariance[]
  usdComparison?:CostVariance
  backup?:BackupSpend
}
