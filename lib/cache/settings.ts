// Open Backup UI v1.5.0
import { z } from 'zod'

export const DEFAULT_CACHE_MINUTES = 60
export const MIN_CACHE_MINUTES = 1
export const MAX_CACHE_MINUTES = 1440
export const cacheRefreshMinutes = z.number().int().min(MIN_CACHE_MINUTES).max(MAX_CACHE_MINUTES)
export const cacheSettingsSchema = z.object({ refreshMinutes: cacheRefreshMinutes }).strict()
export type CacheSettings = z.infer<typeof cacheSettingsSchema>
