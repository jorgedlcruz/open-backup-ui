// Open Backup UI v1.5.0
import type { NextRequest } from 'next/server'
import { catalogScope, inventoryCatalogCache } from '@/lib/inventory-catalog/cache'
import { readRegisteredServerTypes } from '@/lib/inventory-catalog/extension-catalog'
import { availableInventoryIcons } from '@/lib/inventory-catalog/native-icons'
import { managedServerTypes } from '@/lib/inventory-catalog/platforms'
import { withVbrRead } from '@/lib/server/vbr-read'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  return withVbrRead(request, async (_read, _source, _browse, context) => {
    const [revision, nativeIcons] = await Promise.all([context.getRevision(), availableInventoryIcons()])
    if (revision !== '1.3-rev3' || !context.canUseExplorer) {
      return { nativeIcons, configuredPlatforms: [], discoveryAvailable: true, webJobsUrl: null }
    }
    const web = context.getExplorer()
    const scope = catalogScope(context.cacheKey, context.explorerPrincipalKey, revision)
    const types = await inventoryCatalogCache.registeredTypes(scope, () => readRegisteredServerTypes(web.send), context.signal)
    const configuredPlatforms = Object.keys(managedServerTypes).filter(key => managedServerTypes[key].some(type => types?.includes(type)))
    return { nativeIcons, configuredPlatforms, discoveryAvailable: types !== null, webJobsUrl: new URL('/jobs/backup', web.origin).href }
  })
}
