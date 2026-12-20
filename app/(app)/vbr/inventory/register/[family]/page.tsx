// Open Backup UI v1.6.0
import { getRequestI18n } from '@/lib/i18n/server'
import { notFound } from 'next/navigation'
import { isFamily } from '@/lib/inventory-catalog/registration'
import { InventoryRegistration } from '@/components/inventory-catalog/registration'
import { ProxmoxRegistration } from '@/components/inventory-catalog/proxmox-registration'

export async function generateMetadata() {
  const { t } = await getRequestI18n()
  return { title: `${t('Configure inventory source')} | Open Backup UI` }
}
export default async function Page({params}:{params:Promise<{family:string}>}) {
  const {family}=await params
  if(family==='proxmox')return <ProxmoxRegistration/>
  if(!isFamily(family))notFound()
  return <InventoryRegistration key={family} family={family}/>
}
