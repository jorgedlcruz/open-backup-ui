// Open Backup UI v1.5.0
import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { usesVbrApplication } from '@/lib/server/selected-vbr-application'
import { pluginPlatforms } from '@/lib/inventory-catalog/platforms'
import { PluginInventory } from '@/components/inventory-catalog/plugin-inventory'

export default async function Page({params}:{params:Promise<{platform:string}>}) {
  const {platform}=await params
  const plugin=pluginPlatforms.find(item=>item.key===platform)
  if(!plugin)notFound()
  return <PluginInventory platform={plugin.key} name={plugin.name} readOnly={usesVbrApplication(await cookies())}/>
}
