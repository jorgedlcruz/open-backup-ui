// Open Backup UI v1.5.0
import { z } from 'zod'
import { pluginPlatforms } from '../inventory-catalog/platforms'

export const cloudProvider = z.enum(['aws', 'azure', 'gcp'])
export type CloudProvider = z.infer<typeof cloudProvider>
export function providerInfo(provider: CloudProvider) {
  return pluginPlatforms.find(item => item.key === provider)!
}
export const accountTypes: Record<CloudProvider, string[]> = {
  aws: ['Amazon'], azure: ['AzureCompute'], gcp: ['GoogleService'],
}
export const appliance = z.object({
  id: z.string().uuid(), name: z.string(), type: z.string(),
  status: z.string().nullish(), description: z.string().nullish(), updatesState: z.string().nullish(),
  platformServiceDetails: z.object({tag: z.string().min(1)}).nullish(),
})
export type CloudApplianceInventory = {
  source: string
  provider: CloudProvider
  enabled: boolean
  servers: z.infer<typeof appliance>[]
  complete: boolean
  accountCount: number | null
  setupUrl: string
}
