// Open Backup UI v1.5.0
import { notFound } from 'next/navigation'
import { isFamily } from '@/lib/inventory-catalog/registration'
import { InventoryRegistration } from '@/components/inventory-catalog/registration'
import { ProxmoxRegistration } from '@/components/inventory-catalog/proxmox-registration'

export const metadata={title:'Configure inventory source | Open Backup UI'}
export default async function Page({params}:{params:Promise<{family:string}>}) {
  const {family}=await params
  if(family==='proxmox')return <ProxmoxRegistration/>
  if(!isFamily(family))notFound()
  return <InventoryRegistration key={family} family={family}/>
}
