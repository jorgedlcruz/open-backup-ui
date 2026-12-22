// Open Backup UI v1.6.0
import type { NextRequest } from 'next/server'
import { azureSelection } from '@/lib/data-sources/model'
import { azureDataset } from '@/lib/labs/azure-data'
import { isAzureSource } from '@/lib/labs/model'
import { json } from '@/lib/server/kiosk-http'
import { configStore } from '@/lib/server/config-store'
import { azureClient } from '@/lib/server/vbazure'
import { getAzureInventory } from '@/lib/vbazure/service'

export const dynamic = 'force-dynamic'
export async function GET(request: NextRequest) {
  const source = request.nextUrl.searchParams.get('source') ?? ''
  if (!isAzureSource(source)) return json({ error: 'Select a Microsoft Azure widget source.' }, 400)
  const id = azureSelection(request.cookies, configStore.getAll())
  if (!id) return json({ error: 'Select a saved Microsoft Azure connection first.' }, 400)
  try {
    const inventory = await getAzureInventory(await azureClient(id))
    return json(azureDataset(inventory, source))
  } catch {
    return json({ error: 'The Azure appliance could not be read. Check the selected connection.' }, 503)
  }
}
