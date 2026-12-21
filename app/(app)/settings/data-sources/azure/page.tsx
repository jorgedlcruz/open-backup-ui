// Open Backup UI v1.6.0
import { AzureAccess } from '@/components/vbazure/azure-access'

export default async function Page({searchParams}:{searchParams:Promise<{app?:string}>}) {
  return <AzureAccess separate={(await searchParams).app==='separate'}/>
}
