// Open Backup UI v1.5.0
import { InventoryCatalog } from '@/components/inventory-catalog/catalog'
import { cookies } from 'next/headers'
import { usesVbrApplication } from '@/lib/server/selected-vbr-application'
import { getRequestI18n } from '@/lib/i18n/server'

export async function generateMetadata() {
  const { t }=await getRequestI18n()
  return { title:t('Inventory')+' | Open Backup UI' }
}
export default async function Page() { return <InventoryCatalog readOnly={usesVbrApplication(await cookies())}/> }
