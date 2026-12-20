// Open Backup UI v1.6.0
import type { CostVariance } from './cost-variance'

export type AzureApp = {accountId:string; name:string; tenantId:string; clientId:string; subscriptionIds:string[]}
export type AzureSubscription = {id:string; name:string; tenantId:string}
export type SpendScope = {subscriptionId:string; groups:string[]}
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
  source:string; status:'disconnected'|'disabled'|'ready'; asOf?:string
  scopes?:{name:string; groups:string[]; totals:{currency:string; amount:number}[]}[]
  comparisons?:CostVariance[]
}
